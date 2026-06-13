# MyPopcorn Rentals & Studios - Node Review Prototype

## Latest UX Change
The customer booking flow now starts with rental date/time selection.

1. Customer selects pickup date & time.
2. Customer selects return date & time.
3. Backend validates store hours: 8:00 AM to 9:00 PM.
4. Backend applies 30-minute post-return buffer to existing bookings.
5. Only equipment with available serial-number units for the selected window is shown.
6. Customer adds available equipment to cart and checks out.

This avoids showing unavailable items and prevents double booking.

## Business Rules Included
- Hourly rental only.
- Multi-day booking allowed.
- Single pickup/return time for entire cart.
- 24/48/72 hour discount slabs.
- 50% advance during booking.
- Balance at return.
- Aadhaar mandatory during signup.
- Signed cheque mandatory at pickup.
- 30-minute grace period for late return.
- Double hourly late charge after grace, rounded to started hour.
- Mandatory 2 pickup photos per item.
- Mandatory 2 return photos per item.
- Damage charges and notes supported.
- Multi-branch-ready data structure.

## Run Locally
```bash
npm install
npm start
```

Open:
```text
http://localhost:3000
```

## Important API Endpoints
- `GET /api/products/available?pickupAt=...&returnAt=...`
  Returns only available products for selected pickup/return window.

- `GET /api/products/:id/availability?pickupAt=...&returnAt=...`
  Returns available quantity and serials for one product.

- `POST /api/bookings/quote`
  Re-validates availability and calculates price.

- `POST /api/bookings`
  Creates booking after payment confirmation.

## APK Note
This is a Node.js web/PWA prototype. To make an APK, wrap the frontend using Capacitor after confirming the UI and APIs.


## Update: Availability Display Rule

The customer first selects pickup and return date/time. The product grid then shows **all equipment**, not only available items.

- Available items show available quantity and can be added to cart.
- Unavailable items remain visible with hourly price and discount slabs.
- Unavailable items are marked **Sold Out** and the Add/Book button is disabled.
- Customer can change the rental date/time to try making sold-out equipment available.

Backend endpoint updated:

`GET /api/products/available?pickupAt=...&returnAt=...`

Now returns all matching products with:

- `availableQty`
- `isAvailable`
- `availabilityLabel`
