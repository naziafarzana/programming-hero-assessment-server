import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authenticate, authorize } from "../middleware/auth.js";

const router = Router();



 // GET: Admin dashboard statistics
router.get(
  "/stats",
  authenticate,
  authorize("ADMIN"),
  async (_req, res) => {
    const [
      totalUsers,
      totalCustomers,
      totalSellers,
      totalProducts,
      totalOrders,
      paidOrders,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: "CUSTOMER" } }),
      prisma.user.count({ where: { role: "SELLER" } }),
      prisma.product.count(),
      prisma.order.count(),
      prisma.order.findMany({
        where: {
          payment: { is: { status: "PAID" } },
        },
        select: { total: true },
      }),
    ]);

    const totalRevenue = paidOrders.reduce(
      (sum, order) => sum + Number(order.total),
      0
    );

    res.json({
      success: true,
      stats: {
        totalUsers,
        totalCustomers,
        totalSellers,
        totalProducts,
        totalOrders,
        totalRevenue,
      },
    });
  }
);




// GET: View all users
router.get(
  "/users",
  authenticate,
  authorize("ADMIN"),
  async (_req, res) => {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isBlocked: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    res.json({ success: true, users });
  }
);

// PATCH: Change user role
router.patch(
  "/users/:id/role",
  authenticate,
  authorize("ADMIN"),
  async (req, res) => {
    const schema = z.object({
      role: z.enum(["CUSTOMER", "SELLER", "ADMIN"]),
    });

    const validation = schema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid role",
      });
    }

    const user = await prisma.user.update({
      where: { id: String(req.params.id) },
      data: { role: validation.data.role },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
      },
    });

    res.json({ success: true, user });
  }
);

// PATCH: Block or unblock user
router.patch(
  "/users/:id/block",
  authenticate,
  authorize("ADMIN"),
  async (req, res) => {
    const schema = z.object({
      isBlocked: z.boolean(),
    });

    const validation = schema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: "isBlocked must be true or false",
      });
    }

    const user = await prisma.user.update({
      where: { id: String(req.params.id) },
      data: { isBlocked: validation.data.isBlocked },
      select: {
        id: true,
        name: true,
        email: true,
        isBlocked: true,
      },
    });

    res.json({ success: true, user });
  }
);

export default router;