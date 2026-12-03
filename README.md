This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Cấu hình thanh toán PayPal

1. Trong Supabase SQL Editor, chạy `migrations/057_add_paypal_payment.sql` từ dự án `veritygear-admin` trên cơ sở dữ liệu dùng chung.
2. Trong **Apps & Credentials → Sandbox** của PayPal Developer Dashboard, tạo app hoặc mở app có sẵn và lấy **Client ID** và **Secret**. Tạo hoặc lấy thông tin đăng nhập tài khoản **Sandbox Personal** ở **Testing Tools → Sandbox Accounts** để thử vai trò người mua. [Tài khoản PayPal Sandbox](https://developer.paypal.com/sandbox-testing/accounts)
3. Thêm cấu hình sau vào `.env.local` để kiểm tra tại máy, hoặc vào biến môi trường của bản triển khai thử. Khởi động lại `npm run dev` hoặc triển khai lại sau khi cập nhật.

   ```dotenv
   NEXT_PUBLIC_SITE_URL=http://localhost:3000
   PAYPAL_ENV=sandbox
   PAYPAL_CLIENT_ID=your_sandbox_client_id
   PAYPAL_CLIENT_SECRET=your_sandbox_secret
   PAYPAL_WEBHOOK_ID=
   ```

4. Để kiểm tra webhook, đặt `NEXT_PUBLIC_SITE_URL` bằng URL HTTPS công khai của bản thử hoặc URL HTTPS tunnel tới máy local. Thêm webhook `<NEXT_PUBLIC_SITE_URL>/api/webhooks/paypal` vào đúng app PayPal và điền **Webhook ID** vào `PAYPAL_WEBHOOK_ID`. Chọn ba sự kiện `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED` và `PAYMENT.CAPTURE.DENIED`. Có thể thử luồng quay về từ PayPal trên localhost khi chưa cấu hình webhook. [Hướng dẫn cấu hình webhook PayPal](https://developer.paypal.com/payment-methods/webhooks/)
5. Thêm sản phẩm vào giỏ rồi thử cả `/thanh-toan` và `/en/checkout`. Chọn PayPal, đăng nhập bằng tài khoản Sandbox Personal và duyệt khoản thanh toán. Kiểm tra trang kết quả, `payment_status = 'paid'` và `paypal_capture_id` trong Supabase. Thử hủy trên PayPal để xác nhận sản phẩm còn trong giỏ.

Khi lên môi trường thật, đặt `PAYPAL_ENV=live`, dùng Client ID, Secret và Webhook ID của app **Live**, đặt `NEXT_PUBLIC_SITE_URL` đúng tên miền HTTPS của cửa hàng rồi triển khai lại. Bật nhận USD trong **Payment Receiving Preferences** của tài khoản PayPal Business. PayPal thu USD theo tỷ giá `usd_to_vnd_rate` hiện có của website và lưu số tiền USD theo từng đơn. Checkout của cửa hàng có tiếng Việt và tiếng Anh. Trang xác nhận do PayPal hiển thị dùng các ngôn ngữ mà PayPal hỗ trợ. [Tiền tệ PayPal hỗ trợ](https://developer.paypal.com/reference/currency-codes) · [Ngôn ngữ PayPal hỗ trợ](https://developer.paypal.com/reference/locale-codes)

Giữ `PAYPAL_CLIENT_SECRET` trong biến môi trường máy chủ. Đơn PayPal xuất hiện trong **Đơn hàng** của `veritygear-admin` sau khi website xác minh PayPal đã thu tiền. Trang chi tiết đơn hiển thị số tiền USD, mã đơn PayPal và mã giao dịch PayPal.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details
