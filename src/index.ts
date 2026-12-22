import express from "express";
import cors from "cors";
import { prisma } from "./lib/prisma.js";
import authRoutes from "./routes/auth.js";
import { authenticate, authorize } from "./middleware/auth.js";
import productRoutes from "./routes/products.js";
import adminRoutes from "./routes/admin.js";
import orderRoutes from "./routes/orders.js";







const app = express();
const PORT = Number(process.env.PORT) || 5000;


app.use(cors());
app.use(express.urlencoded({ extended: false }));
app.use(express.json());


app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/orders", orderRoutes);


app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "ShopSphere API is running",
  });
});

app.get("/api/health/db", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.status(200).json({
      success: true,
      message: "Database connected successfully",
    });
  } catch (error) {
    console.error("Database connection failed:", error);

    res.status(500).json({
      success: false,
      message: "Database connection failed",
    });
  }
});

// Protected route: authenticated users only
app.get("/api/auth/me", authenticate, async (req, res) => {
  res.json({
    success: true,
    user: req.user,
  });
});

// Admin-only route
app.get(
  "/api/admin/test",
  authenticate,
  authorize("ADMIN"),
  (_req, res) => {
    res.json({
      success: true,
      message: "Admin access granted",
    });
  }
);

app.listen(PORT, () => {
  console.log(`ShopSphere API running on port ${PORT}`);
});
