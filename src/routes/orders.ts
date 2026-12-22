
import { Router } from "express";
import { randomBytes } from "crypto";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authenticate, authorize } from "../middleware/auth.js";

const router = Router();

const checkoutSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().positive(),
      })
    )
    .min(1)
    .refine(
      (items) =>
        new Set(items.map((item) => item.productId)).size === items.length,
      "Duplicate products are not allowed"
    ),
});

// Restore reserved stock and mark an unpaid order as cancelled.
async function failPendingPayment(tranId: string) {
  await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { transactionId: tranId },
      include: {
        order: {
          include: { items: true },
        },
      },
    });

    if (!payment || payment.status !== "PENDING") return;

    const updated = await tx.payment.updateMany({
      where: { id: payment.id, status: "PENDING" },
      data: { status: "FAILED" },
    });

    if (updated.count !== 1) return;

    for (const item of payment.order.items) {
      await tx.product.update({
        where: { id: item.productId },
        data: { stock: { increment: item.quantity } },
      });
    }

    await tx.order.update({
      where: { id: payment.orderId },
      data: { status: "CANCELLED" },
    });
  });
}

// POST: Customer checkout and SSLCommerz session creation
router.post(
  "/checkout",
  authenticate,
  authorize("CUSTOMER"),
  async (req, res) => {
    const validation = checkoutSchema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid checkout information",
        errors: validation.error.flatten(),
      });
    }

    const storeId = process.env.SSLCOMMERZ_STORE_ID;
    const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD;
    const apiUrl = process.env.SSLCOMMERZ_API_URL;
    const clientUrl = process.env.CLIENT_URL;
    const serverUrl = process.env.SERVER_URL;

    if (!storeId || !storePassword || !apiUrl || !clientUrl || !serverUrl) {
      return res.status(500).json({
        success: false,
        message: "Payment gateway configuration is incomplete",
      });
    }

    let createdOrderId: string | null = null;

    try {
      const customer = await prisma.user.findUnique({
        where: { id: req.user!.id },
        select: { name: true, email: true },
      });

      if (!customer) {
        return res.status(404).json({
          success: false,
          message: "Customer not found",
        });
      }

      const order = await prisma.$transaction(async (tx) => {
        const productIds = validation.data.items.map(
          (item) => item.productId
        );

        const products = await tx.product.findMany({
          where: { id: { in: productIds } },
        });

        if (products.length !== productIds.length) {
          throw new Error("One or more products were not found");
        }

        const productMap = new Map(
          products.map((product) => [product.id, product])
        );

        let total = 0;

        for (const item of validation.data.items) {
          const product = productMap.get(item.productId);

          if (!product) throw new Error("Product not found");

          if (product.stock < item.quantity) {
            throw new Error(`Insufficient stock for ${product.name}`);
          }

          total += Number(product.price) * item.quantity;
        }

        if (total < 10 || total > 500000) {
          throw new Error(
            "Payment amount must be between ৳10 and ৳500,000"
          );
        }

        for (const item of validation.data.items) {
          const result = await tx.product.updateMany({
            where: {
              id: item.productId,
              stock: { gte: item.quantity },
            },
            data: { stock: { decrement: item.quantity } },
          });

          if (result.count !== 1) {
            throw new Error("Insufficient stock. Please try again.");
          }
        }

        return tx.order.create({
          data: {
            customerId: req.user!.id,
            total,
            items: {
              create: validation.data.items.map((item) => {
                const product = productMap.get(item.productId)!;

                return {
                  productId: product.id,
                  quantity: item.quantity,
                  unitPrice: product.price,
                };
              }),
            },
            payment: {
              create: {
                amount: total,
                status: "PENDING",
                provider: "SSLCOMMERZ",
              },
            },
          },
          include: { payment: true },
        });
      });

      createdOrderId = order.id;

      // SSLCommerz transaction ID must be unique and no longer than 30 chars.
      const tranId = `SS${Date.now()}${randomBytes(4).toString("hex")}`;

      await prisma.payment.update({
        where: { id: order.payment!.id },
        data: { transactionId: tranId },
      });

      const formData = new URLSearchParams({
        store_id: storeId,
        store_passwd: storePassword,
        total_amount: Number(order.total).toFixed(2),
        currency: "BDT",
        tran_id: tranId,
        success_url: `${serverUrl}/api/orders/payment/success`,
        fail_url: `${serverUrl}/api/orders/payment/fail`,
        cancel_url: `${serverUrl}/api/orders/payment/cancel`,
        emi_option: "0",
        cus_name: customer.name,
        cus_email: customer.email,
        cus_add1: "Dhaka",
        cus_city: "Dhaka",
        cus_postcode: "1000",
        cus_country: "Bangladesh",
        cus_phone: "01700000000",
        shipping_method: "NO",
        num_of_item: String(validation.data.items.length),
        product_name: "ShopSphere Order",
        product_category: "General",
        product_profile: "physical-goods",
      });

      const gatewayResponse = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: formData,
      });

      const gatewayData = (await gatewayResponse.json()) as {
        status?: string;
        GatewayPageURL?: string;
        failedreason?: string;
      };

      if (
        !gatewayResponse.ok ||
        gatewayData.status !== "SUCCESS" ||
        !gatewayData.GatewayPageURL
      ) {
        throw new Error(
          gatewayData.failedreason || "Could not create payment session"
        );
      }

      return res.status(201).json({
        success: true,
        message: "Payment session created",
        gatewayUrl: gatewayData.GatewayPageURL,
        orderId: order.id,
      });
    } catch (error) {
      if (createdOrderId) {
        const payment = await prisma.payment.findUnique({
          where: { orderId: createdOrderId },
        });

        if (payment?.transactionId) {
          await failPendingPayment(payment.transactionId);
        }
      }

      const message =
        error instanceof Error ? error.message : "Checkout failed";

      const status =
        message.includes("not found") ? 404 :
        message.includes("stock") ? 409 :
        message.includes("between") ? 400 : 500;

      return res.status(status).json({
        success: false,
        message,
      });
    }
  }
);

// POST: SSLCommerz successful payment callback
router.post("/payment/success", async (req, res) => {
  const tranId = String(req.body.tran_id || "");
  const valId = String(req.body.val_id || "");

  const clientUrl = process.env.CLIENT_URL;

  if (!tranId || !valId || !clientUrl) {
    return res.status(400).send("Invalid payment callback");
  }

  try {
    const payment = await prisma.payment.findUnique({
      where: { transactionId: tranId },
    });

    if (!payment) {
      return res.status(404).send("Payment not found");
    }

    // Never trust the browser callback alone. Validate with SSLCommerz.
    const validationUrl = new URL(
      "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php"
    );

    validationUrl.searchParams.set("val_id", valId);
    validationUrl.searchParams.set(
      "store_id",
      process.env.SSLCOMMERZ_STORE_ID!
    );
    validationUrl.searchParams.set(
      "store_passwd",
      process.env.SSLCOMMERZ_STORE_PASSWORD!
    );
    validationUrl.searchParams.set("format", "json");

    const response = await fetch(validationUrl);
    const gatewayData = (await response.json()) as Record<string, unknown>;

    const validStatus =
      gatewayData.status === "VALID" ||
      gatewayData.status === "VALIDATED";

    const validAmount =
      Math.abs(Number(gatewayData.amount) - Number(payment.amount)) < 0.01;

    const validTransaction =
      gatewayData.tran_id === tranId &&
      gatewayData.currency === "BDT";

    if (
      !response.ok ||
      !validStatus ||
      !validAmount ||
      !validTransaction ||
      gatewayData.risk_level === "1"
    ) {
      await failPendingPayment(tranId);
      return res.redirect(
        `${clientUrl}/payment/failed?orderId=${payment.orderId}`
      );
    }

    await prisma.$transaction(async (tx) => {
      const updated = await tx.payment.updateMany({
        where: { id: payment.id, status: "PENDING" },
        data: { status: "PAID" },
      });

      if (updated.count === 1) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: { status: "PAID" },
        });
      }
    });

    const latestPayment = await prisma.payment.findUnique({
      where: { id: payment.id },
    });

    if (latestPayment?.status !== "PAID") {
      return res.redirect(
  `${clientUrl}/payment-result?status=failed&orderId=${payment.orderId}`
);
    }

    return res.redirect(
  `${clientUrl}/payment-result?status=success&orderId=${payment.orderId}`
);
  } catch (error) {
    console.error("Payment validation failed:", error);
    return res.redirect(`${clientUrl}/payment-result?status=failed`);
  }
});

// POST: SSLCommerz failed or cancelled payment callback
router.post("/payment/fail", async (req, res) => {
  const tranId = String(req.body.tran_id || "");
  const clientUrl = process.env.CLIENT_URL;

  if (tranId) {
    await failPendingPayment(tranId);
  }

  return res.redirect(`${clientUrl}/payment-result?status=failed`);
});

router.post("/payment/cancel", async (req, res) => {
  const tranId = String(req.body.tran_id || "");
  const clientUrl = process.env.CLIENT_URL;

  if (tranId) {
    await failPendingPayment(tranId);
  }

  return res.redirect(`${clientUrl}/payment-result?status=failed`);
});

// GET: Customer's own order history
router.get(
  "/my-orders",
  authenticate,
  authorize("CUSTOMER"),
  async (req, res) => {
    const orders = await prisma.order.findMany({
      where: { customerId: req.user!.id },
      include: {
        items: {
          include: {
            product: {
              select: { id: true, name: true, imageUrl: true },
            },
          },
        },
        payment: true,
      },
      orderBy: { createdAt: "desc" },
    });

    res.json({ success: true, orders });
  }
);



// DELETE: Customer deletes their own cancelled order
router.delete(
  "/my-orders/:orderId",
  authenticate,
  authorize("CUSTOMER"),
  async (req, res) => {
    try {
      const orderId = String(req.params.orderId);

      const result = await prisma.$transaction(async (tx) => {
        const order = await tx.order.findFirst({
          where: {
            id: orderId,
            customerId: req.user!.id,
            status: "CANCELLED",
          },
          include: {
            payment: true,
          },
        });

        if (!order) {
          return {
            success: false,
            status: 404,
            message: "Cancelled order not found",
          };
        }

        if (order.payment?.status === "PAID") {
          return {
            success: false,
            status: 400,
            message: "Paid orders cannot be deleted",
          };
        }

        await tx.payment.deleteMany({
          where: { orderId: order.id },
        });

        await tx.orderItem.deleteMany({
          where: { orderId: order.id },
        });

        await tx.order.delete({
          where: { id: order.id },
        });

        return {
          success: true,
          status: 200,
          message: "Cancelled order deleted successfully",
        };
      });

      return res.status(result.status).json({
        success: result.success,
        message: result.message,
      });
    } catch (error) {
      console.error("Delete order error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to delete order",
      });
    }
  }
);



// GET: Orders containing this seller's products
router.get(
  "/seller-orders",
  authenticate,
  authorize("SELLER", "ADMIN"),
  async (req, res) => {
    const orders = await prisma.order.findMany({
      where:
        req.user!.role === "ADMIN"
          ? {}
          : {
              items: {
                some: {
                  product: { sellerId: req.user!.id },
                },
              },
            },
      include: {
        customer: {
          select: { id: true, name: true, email: true },
        },
        items: {
          where:
            req.user!.role === "ADMIN"
              ? {}
              : {
                  product: { sellerId: req.user!.id },
                },
          include: {
            product: {
              select: { id: true, name: true },
            },
          },
        },
        payment: true,
      },
      orderBy: { createdAt: "desc" },
    });

    res.json({ success: true, orders });
  }
);

// PATCH: Seller updates order status
router.patch(
  "/:orderId/status",
  authenticate,
  authorize("SELLER", "ADMIN"),
  async (req, res) => {
    const schema = z.object({
      status: z.enum(["PROCESSING", "SHIPPED", "DELIVERED"]),
    });

    const validation = schema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid order status",
      });
    }

    const order = await prisma.order.findUnique({
      where: { id: String(req.params.orderId) },
      include: {
        items: {
          include: { product: true },
        },
      },
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    if (
      req.user!.role === "SELLER" &&
      !order.items.some(
        (item) => item.product.sellerId === req.user!.id
      )
    ) {
      return res.status(403).json({
        success: false,
        message: "You cannot update this order",
      });
    }

    if (order.status !== "PAID" && order.status !== "PROCESSING" &&
        order.status !== "SHIPPED") {
      return res.status(400).json({
        success: false,
        message: "This order cannot be processed yet",
      });
    }

    const updatedOrder = await prisma.order.update({
      where: { id: order.id },
      data: { status: validation.data.status },
    });

    return res.json({
      success: true,
      message: "Order status updated",
      order: updatedOrder,
    });
  }
);

export default router;
