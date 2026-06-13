const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { nanoid } = require('nanoid');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, '..', 'data', 'db.json');
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(UPLOAD_DIR));
app.use(express.static(path.join(__dirname, '..', 'public')));

function readDb() {
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}
function writeDb(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => cb(null, `${Date.now()}-${nanoid(8)}${path.extname(file.originalname)}`)
});
const upload = multer({ storage });

const OPEN_HOUR = 8;
const CLOSE_HOUR = 21;
const BUFFER_MINUTES = 30;
const GRACE_MINUTES = 30;

function parseDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error('Invalid date/time');
  return d;
}
function isWithinStoreHours(date) {
  const hour = date.getHours();
  const minute = date.getMinutes();
  const total = hour * 60 + minute;
  return total >= OPEN_HOUR * 60 && total <= CLOSE_HOUR * 60;
}
function hoursBetween(start, end) {
  return Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60));
}
function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60 * 1000);
}
function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}
function getProduct(db, id) {
  return db.products.find(p => p.id === id);
}
function calculateItemPrice(product, hours, qty) {
  const base = product.hourlyRate * hours * qty;
  let discountPercent = 0;
  if (hours >= 72) discountPercent = product.discounts.h72;
  else if (hours >= 48) discountPercent = product.discounts.h48;
  else if (hours >= 24) discountPercent = product.discounts.h24;
  const discountAmount = Math.round(base * discountPercent / 100);
  return { base, discountPercent, discountAmount, total: base - discountAmount };
}
function availableUnits(db, productId, pickupAt, returnAt) {
  const product = getProduct(db, productId);
  if (!product) return [];
  const blockedEnd = addMinutes(returnAt, BUFFER_MINUTES);
  const bookedSerials = new Set();
  for (const booking of db.bookings.filter(b => !['cancelled', 'completed'].includes(b.status))) {
    for (const item of booking.items) {
      if (item.productId !== productId) continue;
      const existingStart = parseDate(booking.pickupAt);
      const existingBlockedEnd = parseDate(booking.blockedUntil);
      if (overlaps(pickupAt, blockedEnd, existingStart, existingBlockedEnd)) {
        item.serials.forEach(s => bookedSerials.add(s));
      }
    }
  }
  return product.serials.filter(s => s.status === 'available' && !bookedSerials.has(s.serial));
}

app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'MyPopcorn Rentals & Studios' }));
app.get('/api/categories', (_req, res) => res.json(readDb().categories));
app.get('/api/products', (req, res) => {
  const db = readDb();
  let products = db.products;
  if (req.query.category) products = products.filter(p => p.category === req.query.category);
  res.json(products);
});

app.get('/api/products/available', (req, res) => {
  try {
    const db = readDb();
    const pickupAt = parseDate(req.query.pickupAt);
    const returnAt = parseDate(req.query.returnAt);
    if (!isWithinStoreHours(pickupAt) || !isWithinStoreHours(returnAt)) {
      return res.status(400).json({ error: 'Pickup and return must be between 8:00 AM and 9:00 PM' });
    }
    if (returnAt <= pickupAt) return res.status(400).json({ error: 'Return time must be after pickup time' });
    const rentalHours = hoursBetween(pickupAt, returnAt);
    let products = db.products;
    if (req.query.category) products = products.filter(p => p.category === req.query.category);
    const productsWithAvailability = products.map(product => {
      const units = availableUnits(db, product.id, pickupAt, returnAt);
      return {
        ...product,
        availableQty: units.length,
        availableSerials: units.map(u => u.serial),
        isAvailable: units.length > 0,
        availabilityLabel: units.length > 0 ? `${units.length} unit(s) available` : 'Sold Out'
      };
    });
    res.json({ pickupAt, returnAt, rentalHours, products: productsWithAvailability });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/api/products/:id/availability', (req, res) => {
  try {
    const db = readDb();
    const product = getProduct(db, req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    const pickupAt = parseDate(req.query.pickupAt);
    const returnAt = parseDate(req.query.returnAt);
    if (!isWithinStoreHours(pickupAt) || !isWithinStoreHours(returnAt)) {
      return res.status(400).json({ error: 'Pickup and return must be between 8:00 AM and 9:00 PM' });
    }
    if (returnAt <= pickupAt) return res.status(400).json({ error: 'Return time must be after pickup time' });
    const units = availableUnits(db, product.id, pickupAt, returnAt);
    res.json({ productId: product.id, availableQty: units.length, availableSerials: units.map(u => u.serial) });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/api/products/:id', (req, res) => {
  const product = getProduct(readDb(), req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  res.json(product);
});

app.post('/api/auth/signup', (req, res) => {
  const db = readDb();
  const { fullName, mobile, email, password, aadhaarNumber } = req.body;
  if (!fullName || !mobile || !email || !password || !aadhaarNumber) return res.status(400).json({ error: 'Missing required signup/KYC fields' });
  if (db.users.some(u => u.mobile === mobile || u.email === email)) return res.status(409).json({ error: 'User already exists' });
  const user = { id: nanoid(10), fullName, mobile, email, password, aadhaarNumber, kycStatus: 'verified', role: 'customer', createdAt: new Date().toISOString() };
  db.users.push(user); writeDb(db);
  res.json({ user: { ...user, password: undefined }, token: `demo-${user.id}` });
});

app.post('/api/bookings/quote', (req, res) => {
  try {
    const db = readDb();
    const pickupAt = parseDate(req.body.pickupAt);
    const returnAt = parseDate(req.body.returnAt);
    if (!isWithinStoreHours(pickupAt) || !isWithinStoreHours(returnAt)) return res.status(400).json({ error: 'Pickup and return must be between 8:00 AM and 9:00 PM' });
    if (returnAt <= pickupAt) return res.status(400).json({ error: 'Return time must be after pickup time' });
    const rentalHours = hoursBetween(pickupAt, returnAt);
    const items = [];
    let subtotal = 0, discountTotal = 0, finalTotal = 0;
    for (const cartItem of req.body.items || []) {
      const product = getProduct(db, cartItem.productId);
      if (!product) return res.status(404).json({ error: `Product not found: ${cartItem.productId}` });
      const qty = Number(cartItem.qty || 1);
      const available = availableUnits(db, product.id, pickupAt, returnAt);
      if (available.length < qty) return res.status(409).json({ error: `${product.name} has only ${available.length} unit(s) available for selected dates` });
      const price = calculateItemPrice(product, rentalHours, qty);
      subtotal += price.base; discountTotal += price.discountAmount; finalTotal += price.total;
      items.push({ productId: product.id, name: product.name, qty, hourlyRate: product.hourlyRate, ...price, availableSerials: available.slice(0, qty).map(s => s.serial) });
    }
    res.json({ pickupAt, returnAt, rentalHours, subtotal, discountTotal, finalTotal, advance50: Math.round(finalTotal / 2), balanceAtReturn: finalTotal - Math.round(finalTotal / 2), items });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/api/bookings', (req, res) => {
  try {
    const db = readDb();
    const user = db.users.find(u => u.id === req.body.userId);
    if (!user || user.kycStatus !== 'verified') return res.status(403).json({ error: 'Aadhaar KYC is mandatory before booking' });
    const pickupAt = parseDate(req.body.pickupAt);
    const returnAt = parseDate(req.body.returnAt);
    if (!isWithinStoreHours(pickupAt) || !isWithinStoreHours(returnAt)) return res.status(400).json({ error: 'Pickup and return must be between 8:00 AM and 9:00 PM' });
    const rentalHours = hoursBetween(pickupAt, returnAt);
    let finalTotal = 0, subtotal = 0, discountTotal = 0;
    const items = [];
    for (const cartItem of req.body.items || []) {
      const product = getProduct(db, cartItem.productId);
      const qty = Number(cartItem.qty || 1);
      const available = availableUnits(db, product.id, pickupAt, returnAt);
      if (available.length < qty) return res.status(409).json({ error: `${product.name} unavailable` });
      const price = calculateItemPrice(product, rentalHours, qty);
      subtotal += price.base; discountTotal += price.discountAmount; finalTotal += price.total;
      items.push({ productId: product.id, name: product.name, qty, serials: available.slice(0, qty).map(s => s.serial), hourlyRate: product.hourlyRate, equipmentValue: product.equipmentValue });
    }
    const booking = {
      id: `MPR${String(db.bookings.length + 123456).padStart(6, '0')}`,
      userId: user.id,
      branchId: req.body.branchId || 'coimbatore-main',
      pickupAt: pickupAt.toISOString(),
      returnAt: returnAt.toISOString(),
      blockedUntil: addMinutes(returnAt, BUFFER_MINUTES).toISOString(),
      rentalHours,
      items,
      subtotal,
      discountTotal,
      finalTotal,
      advancePaid: Math.round(finalTotal / 2),
      balanceDue: finalTotal - Math.round(finalTotal / 2),
      status: 'upcoming',
      chequeCollected: false,
      termsVersion: db.settings.termsVersion,
      createdAt: new Date().toISOString()
    };
    db.bookings.push(booking); writeDb(db);
    res.status(201).json(booking);
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/api/bookings', (_req, res) => res.json(readDb().bookings));
app.get('/api/admin/dashboard', (_req, res) => {
  const db = readDb();
  res.json({
    totalRevenue: db.bookings.reduce((s, b) => s + b.finalTotal, 0),
    activeRentals: db.bookings.filter(b => b.status === 'active').length,
    upcomingPickups: db.bookings.filter(b => b.status === 'upcoming').length,
    returnsDue: db.bookings.filter(b => b.status === 'active').length,
    products: db.products.length,
    branches: db.branches.length
  });
});

app.post('/api/employee/:bookingId/pickup', upload.array('photos', 100), (req, res) => {
  const db = readDb();
  const booking = db.bookings.find(b => b.id === req.params.bookingId);
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  const expected = booking.items.reduce((sum, i) => sum + i.qty * 2, 0);
  if ((req.files || []).length < expected) return res.status(400).json({ error: `Minimum ${expected} pickup photos required: 2 angles per item` });
  booking.pickupInspection = { photos: req.files.map(f => `/uploads/${f.filename}`), chequeCollected: req.body.chequeCollected === 'true', employeeId: req.body.employeeId, notes: req.body.notes || '', capturedAt: new Date().toISOString() };
  if (!booking.pickupInspection.chequeCollected) return res.status(400).json({ error: 'Signed cheque collection is mandatory before release' });
  booking.status = 'active'; booking.chequeCollected = true; writeDb(db);
  res.json(booking);
});

app.post('/api/employee/:bookingId/return', upload.array('photos', 100), (req, res) => {
  const db = readDb();
  const booking = db.bookings.find(b => b.id === req.params.bookingId);
  if (!booking) return res.status(404).json({ error: 'Booking not found' });
  const expected = booking.items.reduce((sum, i) => sum + i.qty * 2, 0);
  if ((req.files || []).length < expected) return res.status(400).json({ error: `Minimum ${expected} return photos required: 2 angles per item` });
  const actualReturnAt = req.body.actualReturnAt ? parseDate(req.body.actualReturnAt) : new Date();
  const graceEnd = addMinutes(parseDate(booking.returnAt), GRACE_MINUTES);
  let lateFee = 0;
  if (actualReturnAt > graceEnd) {
    const lateHours = Math.ceil((actualReturnAt - graceEnd) / (1000 * 60 * 60));
    const hourlyCartRate = booking.items.reduce((sum, i) => sum + i.hourlyRate * i.qty, 0);
    lateFee = lateHours * hourlyCartRate * 2;
  }
  booking.returnInspection = { photos: req.files.map(f => `/uploads/${f.filename}`), employeeId: req.body.employeeId, notes: req.body.notes || '', damageCharge: Number(req.body.damageCharge || 0), lateFee, balanceCollected: Number(req.body.balanceCollected || 0), chequeReturned: req.body.chequeReturned === 'true', capturedAt: new Date().toISOString() };
  booking.status = 'completed'; writeDb(db);
  res.json(booking);
});

app.get('*', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
app.listen(PORT, () => console.log(`MyPopcorn running at http://localhost:${PORT}`));
