# ShopSphere — Server

ShopSphere is a full-stack small business store application. This repository contains the Express REST API, authentication and authorization logic, database operations, order management, and SSLCommerz payment integration.

## Live Application

- **Backend API:** https://shopsphere-api-b0hi.onrender.com/
- **Frontend:** https://programming-hero-assessment-client.vercel.app/

## Responsibilities

- User registration and login with email/password.
- Google ID token verification.
- JWT generation and protected API access.
- Role-based authorization for Customer, Seller, and Admin.
- Product CRUD with seller ownership checks.
- Server-side product search, filtering, sorting, and pagination.
- Order creation and customer order history.
- Seller order management.
- Admin user, role, and blocking management.
- SSLCommerz sandbox checkout and server-side payment validation.
- Database-backed dashboard statistics.

## User Roles

- **Customer:** Browse products, place orders, pay online, and view own order history.
- **Seller:** Manage own products and eligible orders.
- **Admin:** Manage users and roles, block accounts, and view store-wide orders and payments.

## Technology Stack

- Node.js
- Express 5
- TypeScript
- PostgreSQL
- Prisma ORM
- JWT
- Zod validation
- bcryptjs
- Google Auth Library
- SSLCommerz Sandbox

## Local Setup

### Requirements

- Node.js
- npm
- PostgreSQL database

### Installation

```bash
npm install
```

Create a `.env` file in the server root:

```env
PORT=5000

DATABASE_URL="your_database_connection_string"
DIRECT_URL="your_direct_database_connection_string"

JWT_SECRET="your_jwt_secret"

SSLCOMMERZ_STORE_ID="your_store_id"
SSLCOMMERZ_STORE_PASSWORD="your_store_password"
SSLCOMMERZ_API_URL="https://sandbox.sslcommerz.com/gwprocess/v4/api.php"

CLIENT_URL="http://localhost:3000"
SERVER_URL="http://localhost:5000"

GOOGLE_CLIENT_ID="your_google_oauth_client_id"
```

Use your own credentials. Never commit `.env` or expose private secrets.

### Database Setup

Apply migrations:

```bash
npx prisma migrate deploy
```

Generate Prisma Client:

```bash
npx prisma generate
```

### Start Development Server

```bash
npm run dev
```

The local API runs at `http://localhost:5000`.

### Production Build

```bash
npm run build
```

Start the production server:

```bash
npm start
```

## Security and Validation

- Passwords are hashed before database storage.
- JWT middleware protects private endpoints.
- Role middleware restricts access to role-specific operations.
- Seller ownership is checked on product and order operations.
- Request data is validated on the server.
- Checkout totals and product stock are verified server-side.
- Payment confirmation is based on server-side SSLCommerz validation, not only the frontend redirect.

## Client Repository

[ShopSphere Client](https://github.com/naziafarzana/programming-hero-assessment-client)

## Project Decision

ShopSphere demonstrates a realistic e-commerce backend with separate permissions for customers, sellers, and administrators. PostgreSQL and Prisma provide relational data management, while server-side authorization and payment verification protect important business operations.
