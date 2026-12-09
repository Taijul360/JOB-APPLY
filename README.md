# BanglaBank Careers — Multi-Tenant Job Application SaaS

White-label multi-tenant recruitment platform tailored for Bangladeshi banks and financial institutions, built with React 19, TypeScript, Tailwind CSS, Express, Drizzle ORM (PostgreSQL), Firebase Authentication, Zod, `pdf-lib`, `qrcode`, `react-to-print`, and `@google/genai`.

## Key Features

1. **Multi-Tenant Public Portal (`/j/:slug`)**:
   - Dynamic white-label branding per bank (logo, primary/navy CSS variables, subdomain display, fee & payment accounts).
   - **Pre-Launch Eligibility Checklist** displaying Education, Experience, Age Limit, Fee, and Deadline upfront.
   - **Form Preview Modal** showing all 6 steps before fee payment.
   - **Circular-in-Box Extraction** using Gemini (`gemini-4-hydrogen`) on the server to parse uploaded circular PDFs/images or text with manual confirmation.
   - **Draft Recovery (Mobile + OTP)** and bilingual toggle (বাংলা default / English).

2. **6-Step Application Wizard (`/j/:slug/apply`)**:
   - Step 1: Circular Position Selection
   - Step 2: Personal Information with Zod validation, Honeypot field, HMAC arithmetic Captcha, and server rate limiting
   - Step 3: Dynamic Repeatable Education & Work Experience
   - Step 4: AES-256-GCM Encrypted Document Uploads (Passport Photo, NID, Certificate, CV)
   - Step 5: Payment Gate (bKash/Nagad/Bank) with server-side duplicate TrxID detection
   - Step 6: Review & Final Submit (locked server-side until Step 5 TrxID verification is submitted)
   - Auto-save at every step + 30-minute idle timeout lock.

3. **One-Time Token-Protected Success Screen (`/j/:slug/success/:token`)**:
   - Sequential Application ID (`<Prefix>-<Year>-<6-digit padded>`, e.g., `BJ-2026-000417`)
   - Embedded applicant photo & QR code linking to `/status?id=...`
   - Client-side PDF Registration Card download (`pdf-lib`) & `react-to-print` print layout.

4. **Public Status Check (`/status`) & Role-Guarded Admin Panel (`/admin`)**:
   - Firebase Google Sign-In protected admin dashboard with step-by-step drop-off funnel, 7-day volume chart, TrxID duplicate alerts, decrypted document inspection, CSV export, and bank branding/field customization.

## Environment Variables

See `.env.example` for optional configuration (`GEMINI_API_KEY`, `DOCUMENT_ENCRYPTION_KEY`, `ADMIN_EMAILS`). Cloud SQL PostgreSQL connection variables (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`) are automatically injected by AI Studio.
