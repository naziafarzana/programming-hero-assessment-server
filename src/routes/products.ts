
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authenticate, authorize } from "../middleware/auth.js";
import type { Prisma } from "../generated/prisma/client.js";

const router = Router();

const createProductSchema = z.object({
  name: z.string().trim().min(2),
  description: z.string().trim().min(5),
  price: z.coerce.number().positive(),
  stock: z.coerce.number().int().min(0).default(0),
  imageUrl: z.string().url().optional().nullable(),
});

const updateProductSchema = z.object({
  name: z.string().trim().min(2).optional(),
  description: z.string().trim().min(5).optional(),
  price: z.coerce.number().positive().optional(),
  stock: z.coerce.number().int().min(0).optional(),
  imageUrl: z.string().url().optional().nullable(),
});

// GET: Public product listing with search, filter, sorting and pagination
router.get("/", async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";

    const minPrice =
      req.query.minPrice !== undefined ? Number(req.query.minPrice) : undefined;
    const maxPrice =
      req.query.maxPrice !== undefined ? Number(req.query.maxPrice) : undefined;

    if (
      (minPrice !== undefined && (!Number.isFinite(minPrice) || minPrice < 0)) ||
      (maxPrice !== undefined && (!Number.isFinite(maxPrice) || maxPrice < 0)) ||
      (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid price filter",
      });
    }

    const sortBy = req.query.sortBy === "price" ? "price" : "createdAt";
    const sortOrder = req.query.order === "asc" ? "asc" : "desc";

    const where: Prisma.ProductWhereInput = {};

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ];
    }

    if (minPrice !== undefined || maxPrice !== undefined) {
      where.price = {
        ...(minPrice !== undefined ? { gte: minPrice } : {}),
        ...(maxPrice !== undefined ? { lte: maxPrice } : {}),
      };
    }

    const [products, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: {
          seller: {
            select: { id: true, name: true },
          },
        },
        orderBy: { [sortBy]: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.product.count({ where }),
    ]);

    return res.json({
      success: true,
      products,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Get products error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch products",
    });
  }
});

// GET: Single product
router.get("/:id", async (req, res) => {
  try {
    const product = await prisma.product.findUnique({
      where: { id: String(req.params.id) },
      include: {
        seller: {
          select: { id: true, name: true },
        },
      },
    });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.json({ success: true, product });
  } catch (error) {
    console.error("Get product error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch product",
    });
  }
});

// POST: Seller or Admin creates a product
router.post(
  "/",
  authenticate,
  authorize("SELLER", "ADMIN"),
  async (req, res) => {
    const validation = createProductSchema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid product data",
        errors: validation.error.issues,
      });
    }

    try {
      const product = await prisma.product.create({
        data: {
        name: validation.data.name,
        description: validation.data.description,
        price: validation.data.price,
        stock: validation.data.stock,
        imageUrl: validation.data.imageUrl ?? null,
        sellerId: req.user!.id,
                },
      });

      return res.status(201).json({
        success: true,
        message: "Product created successfully",
        product,
      });
    } catch (error) {
      console.error("Create product error:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to create product",
      });
    }
  }
);

// PATCH: Seller updates own product; Admin can update any product
router.patch(
  "/:id",
  authenticate,
  authorize("SELLER", "ADMIN"),
  async (req, res) => {
    const validation = updateProductSchema.safeParse(req.body);

    if (!validation.success || Object.keys(validation.data ?? {}).length === 0) {
      return res.status(400).json({
        success: false,
        message: "Provide valid product fields to update",
        errors: validation.success ? undefined : validation.error.issues,
      });
    }

    try {
      const productId = String(req.params.id);

      const existingProduct = await prisma.product.findUnique({
        where: { id: productId },
      });

      if (!existingProduct) {
        return res.status(404).json({
          success: false,
          message: "Product not found",
        });
      }

      if (
        req.user!.role !== "ADMIN" &&
        existingProduct.sellerId !== req.user!.id
      ) {
        return res.status(403).json({
          success: false,
          message: "You can only update your own products",
        });
      }

      const product = await prisma.product.update({
        where: { id: productId },
        data: {
  ...(validation.data.name !== undefined && {
    name: validation.data.name,
  }),
  ...(validation.data.description !== undefined && {
    description: validation.data.description,
  }),
  ...(validation.data.price !== undefined && {
    price: validation.data.price,
  }),
  ...(validation.data.stock !== undefined && {
    stock: validation.data.stock,
  }),
  ...(validation.data.imageUrl !== undefined && {
    imageUrl: validation.data.imageUrl,
  }),
},
      });

      return res.json({
        success: true,
        message: "Product updated successfully",
        product,
      });
    } catch (error) {
      console.error("Update product error:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to update product",
      });
    }
  }
);

// DELETE: Seller deletes own product; Admin can delete any product
router.delete(
  "/:id",
  authenticate,
  authorize("SELLER", "ADMIN"),
  async (req, res) => {
    try {
      const productId = String(req.params.id);

      const product = await prisma.product.findUnique({
        where: { id: productId },
      });

      if (!product) {
        return res.status(404).json({
          success: false,
          message: "Product not found",
        });
      }

      if (
        req.user!.role !== "ADMIN" &&
        product.sellerId !== req.user!.id
      ) {
        return res.status(403).json({
          success: false,
          message: "You can only delete your own products",
        });
      }

      await prisma.product.delete({
        where: { id: productId },
      });

      return res.json({
        success: true,
        message: "Product deleted successfully",
      });
    } catch (error) {
      console.error("Delete product error:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to delete product",
      });
    }
  }
);

export default router;
