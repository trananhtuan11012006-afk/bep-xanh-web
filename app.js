/* ==========================================================================
   BẾP XANH - REAL-TIME CLOCK & STREAMLINED OPERATIONS ENGINE (app.js)
   - Đồng hồ thời gian thực chuẩn giờ Việt Nam (GMT+7 / Asia/Ho_Chi_Minh)
   - Tự động đếm ngược chốt ca từng giây trên trang Đặt món
   - Tự động chốt sổ cuối ngày lúc 00:00:00: Đơn cũ tự lưu Kho Lịch Sử, ngày mới reset về 0
   - Ngày phục vụ (serviceDate) gắn bất biến cho từng đơn — không bao giờ trôi ngày
   - 4 Tab Quản lý tinh gọn:
     1. Đơn trong ngày & Kế hoạch Sản xuất/Giao hàng (Làm bao nhiêu, Lúc nào làm, Lúc nào giao, Lúc nào xong)
     2. Thực đơn & Hình ảnh
     3. Ca nhận & Điểm giao
     4. Kho Dữ Liệu Lịch Sử & Xuất Excel (CSV)
   ========================================================================== */

const STORAGE_KEY = 'bep_xanh_app_state_v4';
const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';

function pad2(num) {
  return String(num).padStart(2, '0');
}

// Lấy ngày giờ chuẩn Việt Nam (GMT+7) theo thời gian thực
function getNowVN() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: VN_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(now);

  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });

  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour === '24' ? '0' : map.hour);
  const minute = Number(map.minute);
  const second = Number(map.second);

  const isoDate = `${year}-${pad2(month)}-${pad2(day)}`;
  const timeStr = `${pad2(hour)}:${pad2(minute)}:${pad2(second)}`;
  const shortTimeStr = `${pad2(hour)}:${pad2(minute)}`;
  const totalSeconds = hour * 3600 + minute * 60 + second;

  const weekdayLabel = new Intl.DateTimeFormat('vi-VN', {
    timeZone: VN_TIMEZONE,
    weekday: 'long'
  }).format(now);

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    isoDate,
    timeStr,
    shortTimeStr,
    totalSeconds,
    weekdayLabel
  };
}

function addDaysISO(isoDateStr, deltaDays) {
  const [y, m, d] = (isoDateStr || getNowVN().isoDate).split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

function formatDateVN(isoDateStr) {
  if (!isoDateStr || !isoDateStr.includes('-')) return isoDateStr || '';
  const [y, m, d] = isoDateStr.split('-');
  return `${d}/${m}/${y}`;
}

function formatShortDateVN(isoDateStr) {
  if (!isoDateStr || !isoDateStr.includes('-')) return isoDateStr || '';
  const [, m, d] = isoDateStr.split('-');
  return `${d}/${m}`;
}

function formatSecondsHMS(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`;
}

function timeToMinutes(timeStr) {
  if (!timeStr || !timeStr.includes(':')) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTimeStr(totalMinutes) {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(normalized / 60))}:${pad2(normalized % 60)}`;
}

// Thư viện ảnh món ăn mẫu
const PRESET_IMAGES = [
  { id: 'preset-ga', label: 'Cơm Gà Nướng Sả', url: 'https://images.unsplash.com/photo-1598515214211-89d3c73ae83b?auto=format&fit=crop&w=800&q=80' },
  { id: 'preset-bo', label: 'Cơm Bò Sốt Tiêu Đen', url: 'https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=800&q=80' },
  { id: 'preset-ca', label: 'Cá Hồi Áp Chảo', url: 'https://images.unsplash.com/photo-1467003909585-2f8a72700288?auto=format&fit=crop&w=800&q=80' },
  { id: 'preset-suon', label: 'Sườn Non Nướng BBQ', url: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=800&q=80' },
  { id: 'preset-ucga', label: 'Bowl Ức Gà Eat Clean', url: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=800&q=80' },
  { id: 'preset-com', label: 'Suất Ăn Đầy Đặn', url: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80' }
];

// Danh sách Ca nhận hàng mặc định (kèm giờ chốt, giờ bắt đầu giao, giờ xong ca)
const DEFAULT_SHIFTS = [
  {
    id: 'LUNCH_1130',
    name: 'Ca Trưa (Giao 11:30 - 12:00)',
    shortName: 'Ca Trưa 11:30',
    cutoffHour: 9,
    cutoffMinute: 0,
    deliveryHour: 11,
    deliveryMinute: 30,
    endHour: 12,
    endMinute: 0,
    active: true
  },
  {
    id: 'DINNER_1800',
    name: 'Ca Tối (Giao 18:00 - 18:30)',
    shortName: 'Ca Tối 18:00',
    cutoffHour: 15,
    cutoffMinute: 30,
    deliveryHour: 18,
    deliveryMinute: 0,
    endHour: 18,
    endMinute: 30,
    active: true
  }
];

// Danh sách Địa điểm nhận hàng mặc định
const DEFAULT_HUBS = [
  {
    id: 'HUB_BK_TDN',
    name: 'Cổng Trần Đại Nghĩa - ĐH Bách Khoa HN',
    university: 'ĐH Bách Khoa Hà Nội',
    spotNote: 'Bốt bảo vệ cổng Trần Đại Nghĩa (cạnh cây ATM)',
    travelMinutes: 10,
    active: true
  },
  {
    id: 'HUB_BK_GP',
    name: 'Cổng Parabol Giải Phóng - ĐH Bách Khoa HN',
    university: 'ĐH Bách Khoa Hà Nội',
    spotNote: 'Sảnh bên phải cổng Parabol Giải Phóng',
    travelMinutes: 12,
    active: true
  },
  {
    id: 'HUB_KTQD_A1',
    name: 'Sảnh Tòa A1 - ĐH Kinh Tế Quốc Dân (NEU)',
    university: 'ĐH Kinh Tế Quốc Dân',
    spotNote: 'Bàn nhận đồ Bếp Xanh đối diện sảnh A1',
    travelMinutes: 15,
    active: true
  },
  {
    id: 'HUB_XD_KTX',
    name: 'Ký túc xá ĐH Xây Dựng (Phố Trần Đại Nghĩa)',
    university: 'ĐH Xây Dựng Hà Nội',
    spotNote: 'Cổng chính KTX Xây Dựng',
    travelMinutes: 10,
    active: true
  },
  {
    id: 'HUB_QG_XT',
    name: 'Cổng chính ĐH Quốc Gia HN (144 Xuân Thủy)',
    university: 'ĐH Quốc Gia Hà Nội',
    spotNote: 'Khu vực nhà chờ xe buýt cổng Xuân Thủy',
    travelMinutes: 30,
    active: true
  }
];

const DEFAULT_CLOUD_API_URL = 'https://script.google.com/macros/s/AKfycbwxg6_oRfOWpwWWStPFOfTZaWrn-dGOdJiFiFyRrF77yUytfd3ONIc6t8IfUSWILAuC-w/exec';

function buildInitialState() {
  const todayISO = getNowVN().isoDate;
  const yesterdayISO = addDaysISO(todayISO, -1);
  const twoDaysAgoISO = addDaysISO(todayISO, -2);

  return {
    cloudApiUrl: DEFAULT_CLOUD_API_URL,
    customerDateMode: 'TODAY',
    selectedShiftId: 'LUNCH_1130',
    selectedHubId: 'HUB_BK_TDN',
    selectedCategory: 'ALL',
    adminActiveTab: 'TAB_ORDERS',
    adminOrdersFilter: 'ALL',
    editingDishId: null,
    editingShiftId: null,
    editingHubId: null,
    shifts: JSON.parse(JSON.stringify(DEFAULT_SHIFTS)),
    hubs: JSON.parse(JSON.stringify(DEFAULT_HUBS)),
    dishes: [
      {
        id: 'DISH_01',
        name: 'Cơm Đùi Gà Nướng Sả Mật Ong',
        category: 'Cơm Đầy Đặn',
        price: 42000,
        calories: '620 kcal',
        available: true,
        description: 'Đùi gà góc tư ướp sả tươi & mật ong rừng nướng vàng da, ăn kèm cơm gạo tám ST25, bông cải xanh luộc và canh rong biển.',
        image: 'https://images.unsplash.com/photo-1598515214211-89d3c73ae83b?auto=format&fit=crop&w=800&q=80'
      },
      {
        id: 'DISH_02',
        name: 'Cơm Bò Lúc Lắc Sốt Tiêu Đen',
        category: 'Cơm Đầy Đặn',
        price: 48000,
        calories: '650 kcal',
        available: true,
        description: 'Thăn bò Úc thái vuông áp chảo lửa lớn cùng ớt chuông Đà Lạt, hành tây và sốt tiêu đen Phú Quốc đậm vị.',
        image: 'https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=800&q=80'
      },
      {
        id: 'DISH_03',
        name: 'Cơm Cá Hồi Áp Chảo Sốt Chanh Leo',
        category: 'Healthy & Eat Clean',
        price: 55000,
        calories: '540 kcal',
        available: true,
        description: 'Cá hồi Nauy phi lê áp chảo giòn da, rưới sốt chanh leo thanh mát, dùng kèm cơm gạo lứt tím than và đậu cô ve.',
        image: 'https://images.unsplash.com/photo-1467003909585-2f8a72700288?auto=format&fit=crop&w=800&q=80'
      },
      {
        id: 'DISH_04',
        name: 'Cơm Sườn Non Nướng BBQ Hàn Quốc',
        category: 'Cơm Đầy Đặn',
        price: 45000,
        calories: '680 kcal',
        available: true,
        description: 'Sườn non heo chọn lọc nướng sốt BBQ Hàn Quốc mềm mọng, kèm kim chi cải thảo nhà làm và trứng ốp la.',
        image: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=800&q=80'
      },
      {
        id: 'DISH_05',
        name: 'Bowl Ức Gà Áp Chảo & Gạo Lứt',
        category: 'Healthy & Eat Clean',
        price: 40000,
        calories: '460 kcal',
        available: true,
        description: 'Suất ăn giàu đạm ít béo cho sinh viên & giảng viên: ức gà thảo mộc mềm ngọt, ngô ngọt, trứng luộc lòng đào.',
        image: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=800&q=80'
      }
    ],
    orders: [
      // === ĐƠN PHỤC VỤ HÔM NAY ===
      {
        id: 'BX-1041',
        serviceDate: todayISO,
        orderTime: '07:25',
        customerName: 'Vũ Ngọc Ánh (SV ĐH Quốc Gia)',
        customerPhone: '0904556677',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_QG_XT',
        paymentMethod: 'Chuyển khoản QR',
        items: [
          { dishId: 'DISH_03', quantity: 2, price: 55000 },
          { dishId: 'DISH_05', quantity: 2, price: 40000 }
        ]
      },
      {
        id: 'BX-1042',
        serviceDate: todayISO,
        orderTime: '07:45',
        customerName: 'Nguyễn Minh Hoàng (SV K67 CNTT)',
        customerPhone: '0984123456',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_BK_TDN',
        paymentMethod: 'Chuyển khoản QR',
        items: [
          { dishId: 'DISH_01', quantity: 3, price: 42000 },
          { dishId: 'DISH_05', quantity: 1, price: 40000 }
        ]
      },
      {
        id: 'BX-1043',
        serviceDate: todayISO,
        orderTime: '08:05',
        customerName: 'Phạm Hương Giang (CLB Sinh Viên NEU)',
        customerPhone: '0933445566',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_KTQD_A1',
        paymentMethod: 'Chuyển khoản QR',
        items: [
          { dishId: 'DISH_01', quantity: 4, price: 42000 },
          { dishId: 'DISH_02', quantity: 2, price: 48000 }
        ]
      },
      {
        id: 'BX-1044',
        serviceDate: todayISO,
        orderTime: '08:20',
        customerName: 'Trần Quốc Bảo (SV K68 Cơ Khí)',
        customerPhone: '0977889900',
        shiftId: 'DINNER_1800',
        hubId: 'HUB_BK_GP',
        paymentMethod: 'Tiền mặt khi nhận',
        items: [
          { dishId: 'DISH_04', quantity: 3, price: 45000 }
        ]
      },
      {
        id: 'BX-1045',
        serviceDate: todayISO,
        orderTime: '08:30',
        customerName: 'Đỗ Tuấn Kiệt (KTX Xây Dựng)',
        customerPhone: '0966112233',
        shiftId: 'DINNER_1800',
        hubId: 'HUB_XD_KTX',
        paymentMethod: 'Chuyển khoản QR',
        items: [
          { dishId: 'DISH_01', quantity: 2, price: 42000 },
          { dishId: 'DISH_02', quantity: 1, price: 48000 }
        ]
      },

      // === ĐƠN CŨ TỰ ĐỘNG NẰM TRONG KHO LỊCH SỬ ===
      {
        id: 'BX-0988',
        serviceDate: yesterdayISO,
        orderTime: '08:10',
        customerName: 'Ngô Thanh Tùng (SV Bách Khoa)',
        customerPhone: '0983112299',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_BK_TDN',
        paymentMethod: 'Chuyển khoản QR',
        items: [
          { dishId: 'DISH_01', quantity: 5, price: 42000 },
          { dishId: 'DISH_02', quantity: 3, price: 48000 }
        ]
      },
      {
        id: 'BX-0989',
        serviceDate: yesterdayISO,
        orderTime: '08:35',
        customerName: 'TS. Hoàng Minh Châu (Giảng viên NEU)',
        customerPhone: '0915667788',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_KTQD_A1',
        paymentMethod: 'Chuyển khoản QR',
        items: [
          { dishId: 'DISH_03', quantity: 4, price: 55000 }
        ]
      },
      {
        id: 'BX-0941',
        serviceDate: twoDaysAgoISO,
        orderTime: '07:50',
        customerName: 'CLB Tình Nguyện ĐH Quốc Gia',
        customerPhone: '0908998877',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_QG_XT',
        paymentMethod: 'Chuyển khoản QR',
        items: [
          { dishId: 'DISH_01', quantity: 10, price: 42000 },
          { dishId: 'DISH_04', quantity: 5, price: 45000 }
        ]
      }
    ]
  };
}

let state = loadState();
let cart = [{ dishId: 'DISH_01', quantity: 1 }];
let lastTrackedDateISO = getNowVN().isoDate;
let lastShiftPhaseSignature = '';

function normalizeServiceDateISO(rawVal, fallbackISO) {
  const s = String(rawVal || '').replace(/^'/, '').trim();
  if (!s) return fallbackISO;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) return `${dmy[3]}-${pad2(Number(dmy[2]))}-${pad2(Number(dmy[1]))}`;
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(parsed);
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  }
  return fallbackISO;
}

function normalizeOrderTimeStr(rawVal, createdAt) {
  const s = String(rawVal || '').replace(/^'/, '').trim();
  if (/^\d{1,2}:\d{2}$/.test(s)) {
    const [h, m] = s.split(':');
    return `${pad2(Number(h))}:${pad2(Number(m))}`;
  }
  // Xử lý trường hợp Google Sheets tự ép chuỗi "HH:MM" thành Date năm 1899
  if (s.includes('1899') || s.includes('GMT')) {
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      const timeStr = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Los_Angeles',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(parsed);
      if (/^\d{2}:\d{2}$/.test(timeStr)) return timeStr;
    }
  }
  const m = (s || String(createdAt || '')).match(/(\d{1,2}:\d{2})/);
  return m ? m[1] : '08:00';
}

function normalizeOrders(ordersList) {
  const todayISO = getNowVN().isoDate;
  return (ordersList || []).map(o => {
    const serviceDate = normalizeServiceDateISO(o.serviceDate, todayISO);
    const orderTime = normalizeOrderTimeStr(o.orderTime, o.createdAt);
    const inferredStatus = (o.deliveryStatus === 'DELIVERED' || o.fulfillmentStatus === 'DELIVERED' || serviceDate < todayISO)
      ? 'DELIVERED'
      : 'PENDING';
    return {
      ...o,
      serviceDate,
      orderTime,
      deliveryStatus: o.deliveryStatus || inferredStatus
    };
  });
}

function normalizeShifts(shiftsList) {
  return (shiftsList || DEFAULT_SHIFTS).map(s => {
    const cutoffMins = s.cutoffHour * 60 + s.cutoffMinute;
    const deliveryMins = s.deliveryHour * 60 + s.deliveryMinute;
    const diffMins = deliveryMins >= cutoffMins ? (deliveryMins - cutoffMins) : (1440 - cutoffMins + deliveryMins);
    const endMins = (s.endHour != null)
      ? (s.endHour * 60 + (s.endMinute || 0))
      : (deliveryMins + 30);
    return {
      ...s,
      productionMinutes: Number(s.productionMinutes) > 0 ? Number(s.productionMinutes) : (diffMins || 150),
      endHour: Math.floor((endMins % 1440) / 60),
      endMinute: endMins % 60,
      active: s.active !== false
    };
  });
}

function formatDurationVN(totalMins) {
  const m = Math.max(0, Math.round(Number(totalMins) || 0));
  const hrs = Math.floor(m / 60);
  const mins = m % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}p`;
  if (hrs > 0) return `${hrs} giờ`;
  return `${mins} phút`;
}

function loadState() {
  const defaults = buildInitialState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('bep_xanh_app_state_v3');
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...defaults,
        ...parsed,
        adminActiveTab: ['TAB_ORDERS', 'TAB_MENU', 'TAB_CONFIG', 'TAB_ARCHIVE'].includes(parsed.adminActiveTab)
          ? parsed.adminActiveTab
          : 'TAB_ORDERS',
        shifts: normalizeShifts(Array.isArray(parsed.shifts) && parsed.shifts.length > 0 ? parsed.shifts : defaults.shifts),
        hubs: Array.isArray(parsed.hubs) && parsed.hubs.length > 0
          ? parsed.hubs.map(h => ({ travelMinutes: 12, ...h }))
          : defaults.hubs,
        orders: Array.isArray(parsed.orders)
          ? normalizeOrders(parsed.orders)
          : defaults.orders,
        cloudApiUrl: parsed.cloudApiUrl || DEFAULT_CLOUD_API_URL
      };
    }
  } catch (e) {
    console.warn('Không thể đọc localStorage, dùng dữ liệu mặc định:', e);
  }
  return defaults;
}

let isCloudSyncing = false;
let isCloudHydrated = false;
let knownOrderIds = new Set(state.orders.map(o => o.id));
let unreadNewOrders = [];
let newlyArrivedOrderIds = new Set();
let soundEnabled = true;
const BASE_PAGE_TITLE = 'Bếp Xanh — Cơm Nóng Đặt Trước | Giao Nhanh Cổng Trường Đại Học';

function playNewOrderChime() {
  if (!soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    [880, 1174.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.16);
      gain.gain.setValueAtTime(0.001, now + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.16 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.16 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.16);
      osc.stop(now + i * 0.16 + 0.38);
    });
  } catch (e) {
    // Trình duyệt chưa có tương tác âm thanh
  }
}

function toggleNotificationSound() {
  soundEnabled = !soundEnabled;
  const btn = document.getElementById('btn-toggle-sound');
  if (btn) {
    btn.textContent = soundEnabled ? '🔊 Chuông báo: Bật' : '🔇 Chuông báo: Tắt';
  }
  if (soundEnabled) playNewOrderChime();
  showToast(soundEnabled ? 'Đã bật âm thanh chuông báo khi có đơn mới!' : 'Đã tắt âm thanh chuông báo.');
}

function renderNewOrderNotifications() {
  const navBadge = document.getElementById('nav-admin-unread-badge');
  const alertBox = document.getElementById('admin-new-orders-alert');
  const alertCount = document.getElementById('alert-unread-count');
  const alertList = document.getElementById('admin-new-orders-alert-list');
  const count = unreadNewOrders.length;

  document.title = count > 0 ? `(${count} đơn mới!) ${BASE_PAGE_TITLE}` : BASE_PAGE_TITLE;

  if (navBadge) {
    navBadge.textContent = count;
    navBadge.classList.toggle('hidden', count === 0);
  }

  if (!alertBox || !alertList) return;
  if (count === 0) {
    alertBox.classList.add('hidden');
    return;
  }

  alertBox.classList.remove('hidden');
  if (alertCount) alertCount.textContent = count;

  alertList.innerHTML = unreadNewOrders.slice(0, 6).map(o => {
    const shift = getShiftById(o.shiftId);
    const hub = getHubById(o.hubId);
    const totalPortions = (o.items || []).reduce((s, i) => s + i.quantity, 0);
    const totalMoney = (o.items || []).reduce((s, i) => s + i.quantity * i.price, 0);
    return `
      <div class="new-order-alert-item">
        <div>
          <strong style="color:var(--orange-700); font-family:var(--font-mono);">#${o.id}</strong>
          • <strong>${o.customerName}</strong> (📞 ${o.customerPhone})
          <div style="font-size:0.74rem; color:var(--text-secondary); margin-top:2px;">
            ${formatDateVN(o.serviceDate)} • ${shift.shortName} • 📍 ${hub.name}
          </div>
        </div>
        <div style="text-align:right; font-family:var(--font-mono);">
          <strong>${totalPortions} suất</strong> • <strong style="color:var(--orange-600);">${formatVND(totalMoney)}</strong>
        </div>
      </div>
    `;
  }).join('');
}

function acknowledgeNewOrders() {
  unreadNewOrders = [];
  newlyArrivedOrderIds.clear();
  renderNewOrderNotifications();
  renderAdminOrdersTab();
  showToast('Đã xác nhận toàn bộ thông báo đơn hàng mới!');
}

function jumpToTodayOrdersAndAck() {
  switchAppMode('ADMIN');
  switchAdminTab('TAB_ORDERS');
  const scopeSelect = document.getElementById('admin-orders-day-scope');
  if (scopeSelect) scopeSelect.value = 'TODAY';
  renderAdminOrdersTab();
  const tbody = document.getElementById('admin-orders-tbody');
  if (tbody) tbody.scrollIntoView({ behavior: 'smooth', block: 'center' });
  unreadNewOrders = [];
  renderNewOrderNotifications();
}

function updateRealtimeSyncStatusUI(statusText) {
  const el = document.getElementById('realtime-sync-status');
  if (el) el.textContent = statusText;
}

function saveState(skipCloudPush = false) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('Không thể lưu localStorage:', e);
  }
  if (!skipCloudPush && state.cloudApiUrl) {
    pushStateToCloud();
  }
}

function isAdminViewActive() {
  const adminView = document.getElementById('view-admin');
  return Boolean(adminView && !adminView.classList.contains('hidden'));
}

async function postPayloadToCloud(payload) {
  if (!state.cloudApiUrl) return;
  try {
    await fetch(state.cloudApiUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    console.warn('Không thể đẩy dữ liệu lên Cloud API:', err);
  }
}

function serializeOrderForSheets(o) {
  const cleanDate = normalizeServiceDateISO(o.serviceDate, getNowVN().isoDate);
  const cleanTime = normalizeOrderTimeStr(o.orderTime, o.createdAt);
  const cleanPhone = String(o.customerPhone || '').replace(/^'/, '');
  return {
    ...o,
    // Dấu ' ở đầu giúp Google Sheets lưu đúng dạng Văn bản (Plain Text), không tự ép thành Date/Time hay mất số 0 đầu SĐT
    serviceDate: `'${cleanDate}`,
    orderTime: `'${cleanTime}`,
    customerPhone: cleanPhone ? `'${cleanPhone}` : ''
  };
}

async function pushStateToCloud() {
  await postPayloadToCloud({
    action: 'SYNC_STATE',
    data: {
      dishes: state.dishes,
      orders: state.orders.map(serializeOrderForSheets),
      shifts: state.shifts,
      hubs: state.hubs
    }
  });
}

async function appendOrderToCloud(order) {
  await postPayloadToCloud({
    action: 'APPEND_ORDER',
    order: serializeOrderForSheets(order),
    dishes: state.dishes.map(d => ({ id: d.id, name: d.name })),
    // Tương thích ngược nếu Apps Script trên Google Sheets chưa kịp nâng lên bản v2.0
    data: {
      dishes: state.dishes,
      orders: state.orders,
      shifts: state.shifts,
      hubs: state.hubs
    }
  });
}

async function updateOrderStatusOnCloud(orderIds, deliveryStatus) {
  await postPayloadToCloud({
    action: 'UPDATE_ORDER_STATUS',
    orderIds,
    deliveryStatus,
    // Tương thích ngược nếu Apps Script trên Google Sheets chưa kịp nâng lên bản v2.0
    data: {
      dishes: state.dishes,
      orders: state.orders,
      shifts: state.shifts,
      hubs: state.hubs
    }
  });
}

function buildCacheBustedUrl(baseUrl) {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}_t=${Date.now()}`;
}

async function syncFromCloudNow(silent = false, isAutoPoll = false) {
  if (!state.cloudApiUrl) {
    if (!silent) showToast('Vui lòng dán link Google Sheets Web App URL vào ô Kết nối Cloud!');
    return;
  }
  if (isCloudSyncing) return;
  isCloudSyncing = true;

  try {
    const res = await fetch(buildCacheBustedUrl(state.cloudApiUrl), { cache: 'no-store' });
    const json = await res.json();
    const nowTime = getNowVN().timeStr;

    if (json && json.status === 'OK' && json.data) {
      const incomingOrders = Array.isArray(json.data.orders) ? normalizeOrders(json.data.orders) : null;
      const arrivedOrders = [];

      if (incomingOrders) {
        if (isCloudHydrated) {
          incomingOrders.forEach(o => {
            if (!knownOrderIds.has(o.id)) {
              arrivedOrders.push(o);
              newlyArrivedOrderIds.add(o.id);
            }
          });
        }
        state.orders = incomingOrders;
        knownOrderIds = new Set(state.orders.map(o => o.id));
      }

      if (Array.isArray(json.data.dishes) && json.data.dishes.length > 0) state.dishes = json.data.dishes;
      if (Array.isArray(json.data.shifts) && json.data.shifts.length > 0) state.shifts = normalizeShifts(json.data.shifts);
      if (Array.isArray(json.data.hubs) && json.data.hubs.length > 0) {
        state.hubs = json.data.hubs.map(h => ({ travelMinutes: 12, ...h }));
      }

      isCloudHydrated = true;
      ensureValidSelections();
      saveState(true);

      // Cập nhật giao diện mượt mà (không reset form đang nhập dở của Quản lý khi auto-poll)
      if (isAutoPoll) {
        renderAdminKPIs();
        renderDailyProductionPlan();
        renderAdminOrdersTab();
        renderAdminArchiveTab();
        // Nếu đang ở giao diện khách thì chỉ cập nhật thực đơn/ca nếu không làm mất giỏ
        const customerVisible = !document.getElementById('view-customer')?.classList.contains('hidden');
        if (customerVisible) {
          renderOrderPickupControls();
          renderMenuGrid();
        }
      } else {
        renderCustomerView();
        renderAdminDashboard();
      }

      // KÍCH HOẠT THÔNG BÁO NGAY LẬP TỨC KHI CÓ ĐƠN MỚI TỪ THIẾT BỊ KHÁC
      if (arrivedOrders.length > 0) {
        unreadNewOrders = [...arrivedOrders, ...unreadNewOrders];
        renderNewOrderNotifications();
        playNewOrderChime();

        const first = arrivedOrders[0];
        const qty = (first.items || []).reduce((s, i) => s + i.quantity, 0);
        if (arrivedOrders.length === 1) {
          showToast(`🔔 ĐƠN HÀNG MỚI #${first.id} từ ${first.customerName} (${qty} suất) vừa gửi về!`);
        } else {
          showToast(`🔔 CÓ ${arrivedOrders.length} ĐƠN HÀNG MỚI vừa gửi về mục Đơn trong ngày!`);
        }
      }

      updateRealtimeSyncStatusUI(`⚡ Tự động cập nhật mỗi 5s • Vừa kiểm tra: ${nowTime}`);
      if (!silent) showToast('Đã đồng bộ dữ liệu mới nhất từ Google Sheets Cloud!');
    } else if (json && json.status === 'EMPTY') {
      isCloudHydrated = true;
      await pushStateToCloud();
      updateRealtimeSyncStatusUI(`⚡ Tự động cập nhật mỗi 5s • Khởi tạo lúc ${nowTime}`);
      if (!silent) showToast('Đã khởi tạo dữ liệu lên Google Sheets thành công!');
    }
  } catch (err) {
    updateRealtimeSyncStatusUI('⚠️ Đang thử kết nối lại Cloud...');
    if (!silent) showToast('Không thể kết nối Cloud URL. Kiểm tra lại quyền "Anyone" trên Apps Script.');
  } finally {
    isCloudSyncing = false;
  }
}

function saveCloudApiUrl() {
  const input = document.getElementById('cloud-api-url-input');
  if (!input) return;
  const url = input.value.trim();
  state.cloudApiUrl = url;
  isCloudHydrated = false;
  saveState(true);
  updateCloudBadgeUI();
  if (url) {
    showToast('Đã lưu link Cloud Database! Đang đồng bộ...');
    syncFromCloudNow();
  } else {
    showToast('Đã chuyển về chế độ lưu trên trình duyệt (Local).');
  }
}

function updateCloudBadgeUI() {
  const input = document.getElementById('cloud-api-url-input');
  const badge = document.getElementById('cloud-sync-badge');
  if (input) input.value = state.cloudApiUrl || '';
  if (badge) {
    if (state.cloudApiUrl) {
      badge.className = 'badge badge-green';
      badge.textContent = '🟢 Đã kết nối Google Sheets Cloud';
    } else {
      badge.className = 'badge badge-orange';
      badge.textContent = 'Chế độ Local Demo';
    }
  }
}

/* ==========================================================================
   TRA CỨU DỮ LIỆU & PHÂN TÁCH NGÀY THEO ĐỒNG HỒ CHUẨN GMT+7
   ========================================================================== */
function formatVND(amount) {
  return Number(amount || 0).toLocaleString('vi-VN') + 'đ';
}

function getActiveShifts() {
  const active = (state.shifts || []).filter(s => s.active !== false);
  return active.length > 0 ? active : state.shifts;
}

function getActiveHubs() {
  const active = (state.hubs || []).filter(h => h.active !== false);
  return active.length > 0 ? active : state.hubs;
}

function getShiftById(shiftId) {
  return (state.shifts || []).find(s => s.id === shiftId)
    || DEFAULT_SHIFTS.find(s => s.id === shiftId)
    || state.shifts[0];
}

function getHubById(hubId) {
  return (state.hubs || []).find(h => h.id === hubId)
    || DEFAULT_HUBS.find(h => h.id === hubId)
    || state.hubs[0];
}

function getDishById(dishId) {
  return state.dishes.find(d => d.id === dishId);
}

// Tách bạch hoàn toàn theo đồng hồ chuẩn GMT+7 (không bao giờ để đơn cũ trôi sang ngày mới)
function getTodayOrders() {
  const todayISO = getNowVN().isoDate;
  return state.orders.filter(o => o.serviceDate === todayISO);
}

function getUpcomingOrders() {
  const todayISO = getNowVN().isoDate;
  return state.orders.filter(o => o.serviceDate > todayISO);
}

function getArchivedOrders() {
  const todayISO = getNowVN().isoDate;
  return state.orders.filter(o => o.serviceDate < todayISO);
}

function ensureValidSelections() {
  const activeShifts = getActiveShifts();
  if (!activeShifts.some(s => s.id === state.selectedShiftId) && activeShifts.length > 0) {
    state.selectedShiftId = activeShifts[0].id;
  }
  const activeHubs = getActiveHubs();
  if (!activeHubs.some(h => h.id === state.selectedHubId) && activeHubs.length > 0) {
    state.selectedHubId = activeHubs[0].id;
  }
}

// Trạng thái thực tế của 1 Ca trong ngày hôm nay theo đồng hồ chuẩn GMT+7
function getShiftLivePhase(shift, nowVN = getNowVN()) {
  const cutoffSec = shift.cutoffHour * 3600 + shift.cutoffMinute * 60;
  const deliverySec = shift.deliveryHour * 3600 + shift.deliveryMinute * 60;
  const endSec = (shift.endHour != null ? shift.endHour : shift.deliveryHour) * 3600
    + (shift.endMinute != null ? shift.endMinute : (shift.deliveryMinute + 30)) * 60;

  // Giờ chốt sổ CHÍNH LÀ Giờ bắt đầu làm
  const cutoffStr = `${pad2(shift.cutoffHour)}:${pad2(shift.cutoffMinute)}`;
  const cookStartStr = cutoffStr;
  const deliveryStr = `${pad2(shift.deliveryHour)}:${pad2(shift.deliveryMinute)}`;
  const endStr = `${pad2(Math.floor((endSec / 60) % 1440 / 60))}:${pad2(Math.floor((endSec / 60) % 60))}`;

  const cutoffMins = shift.cutoffHour * 60 + shift.cutoffMinute;
  const deliveryMins = shift.deliveryHour * 60 + shift.deliveryMinute;
  const productionMinutes = Number(shift.productionMinutes) > 0
    ? Number(shift.productionMinutes)
    : Math.max(15, deliveryMins - cutoffMins);
  const productionDurationLabel = formatDurationVN(productionMinutes);

  if (nowVN.totalSeconds < cutoffSec) {
    const remainingSec = cutoffSec - nowVN.totalSeconds;
    return {
      phase: 'OPEN',
      isOpen: true,
      remainingSec,
      productionRemainingSec: deliverySec - cutoffSec,
      productionMinutes,
      productionDurationLabel,
      label: 'Đang nhận đơn',
      badgeClass: 'badge-green',
      cardClass: '',
      cutoffStr,
      cookStartStr,
      deliveryStr,
      endStr
    };
  }
  if (nowVN.totalSeconds < deliverySec) {
    return {
      phase: 'PRODUCING',
      isOpen: false,
      remainingSec: 0,
      productionRemainingSec: deliverySec - nowVN.totalSeconds,
      productionMinutes,
      productionDurationLabel,
      label: 'Đã chốt sổ • Đang thực hiện',
      badgeClass: 'badge-orange',
      cardClass: 'shift-producing',
      cutoffStr,
      cookStartStr,
      deliveryStr,
      endStr
    };
  }
  if (nowVN.totalSeconds < endSec) {
    return {
      phase: 'DELIVERING',
      isOpen: false,
      remainingSec: 0,
      productionRemainingSec: 0,
      productionMinutes,
      productionDurationLabel,
      label: 'Đang giao tới điểm hẹn',
      badgeClass: 'badge-info',
      cardClass: 'shift-producing',
      cutoffStr,
      cookStartStr,
      deliveryStr,
      endStr
    };
  }
  return {
    phase: 'DONE',
    isOpen: false,
    remainingSec: 0,
    productionRemainingSec: 0,
    productionMinutes,
    productionDurationLabel,
    label: 'Đã hoàn tất ca',
    badgeClass: 'badge-green',
    cardClass: 'shift-done',
    cutoffStr,
    cookStartStr,
    deliveryStr,
    endStr
  };
}

function checkCustomerShiftStatus(shiftId, dateMode = state.customerDateMode) {
  const nowVN = getNowVN();
  const shift = getShiftById(shiftId);
  const live = getShiftLivePhase(shift, nowVN);

  if (dateMode === 'TOMORROW') {
    const tomorrowISO = addDaysISO(nowVN.isoDate, 1);
    const secsUntilMidnight = 86400 - nowVN.totalSeconds;
    const cutoffSecTomorrow = shift.cutoffHour * 3600 + shift.cutoffMinute * 60;
    const remainingSec = secsUntilMidnight + cutoffSecTomorrow;
    return {
      isOpen: true,
      countdownText: `Còn ${formatSecondsHMS(remainingSec)}`,
      badgeClass: 'badge-green',
      badgeText: `🟢 Mở đặt (${formatShortDateVN(tomorrowISO)})`,
      detailText: `Đặt trước cho ngày mai (${formatDateVN(tomorrowISO)}) • Giao lúc ${live.deliveryStr}`
    };
  }

  if (live.isOpen) {
    return {
      isOpen: true,
      countdownText: `Còn ${formatSecondsHMS(live.remainingSec)}`,
      badgeClass: 'badge-green',
      badgeText: '🟢 Đang nhận đơn',
      detailText: `Tự động chốt đơn lúc ${live.cutoffStr} hôm nay • Giao lúc ${live.deliveryStr}`
    };
  }

  return {
    isOpen: false,
    countdownText: `Đã chốt ${live.cutoffStr}`,
    badgeClass: 'badge-danger',
    badgeText: '🔒 Đã khóa ca',
    detailText: `Ca hôm nay đã chốt sổ lúc ${live.cutoffStr}. Vui lòng chọn Ca khác hoặc "Ngày mai"!`
  };
}

function showToast(message) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast-msg';
  el.innerHTML = `<span>✅</span> <span>${message}</span>`;
  container.appendChild(el);
  setTimeout(() => { el.remove(); }, 3400);
}

/* ==========================================================================
   VÒNG LẶP ĐỒNG HỒ THỜI GIAN THỰC (CHẠY MỖI 1 GIÂY — TỰ CHỐT CA & QUA NGÀY)
   ========================================================================== */
function tickRealTimeClock() {
  const nowVN = getNowVN();

  // 1. Cập nhật đồng hồ thời gian thực trên thanh Navbar & Banner Quản lý
  const dateEl = document.getElementById('live-clock-date');
  const timeEl = document.getElementById('live-clock-time');
  const adminDatePill = document.getElementById('admin-working-date-pill');

  if (dateEl) dateEl.textContent = formatDateVN(nowVN.isoDate);
  if (timeEl) timeEl.textContent = nowVN.timeStr;
  if (adminDatePill) {
    adminDatePill.textContent = `📅 ${nowVN.weekdayLabel}, ${formatDateVN(nowVN.isoDate)} • ${nowVN.timeStr} (GMT+7)`;
  }

  // 2. Cập nhật đồng hồ đếm ngược từng giây trong khung Đặt hàng của Khách
  const st = checkCustomerShiftStatus(state.selectedShiftId, state.customerDateMode);
  const countdownEl = document.getElementById('customer-countdown-clock');
  const badgeEl = document.getElementById('cutoff-status-badge');
  if (countdownEl) countdownEl.textContent = st.countdownText;
  if (badgeEl) {
    badgeEl.className = `badge ${st.badgeClass}`;
    badgeEl.textContent = st.badgeText;
  }

  // 3. Tự động phát hiện đúng khoảnh khắc qua 00:00:00 sang ngày mới
  if (nowVN.isoDate !== lastTrackedDateISO) {
    lastTrackedDateISO = nowVN.isoDate;
    state.customerDateMode = 'TODAY';
    renderCustomerView();
    renderAdminDashboard();
    showToast(`🌙 Đã sang ngày mới ${formatDateVN(nowVN.isoDate)}! Đơn ngày cũ tự động chuyển vào Kho Lịch Sử.`);
    return;
  }

  // 4. Tự động phát hiện đúng giây chuyển trạng thái ca (VD: 08:59:59 -> 09:00:00 chốt sổ ca)
  const currentPhaseSig = state.shifts.map(s => `${s.id}:${getShiftLivePhase(s, nowVN).phase}`).join('|');
  if (lastShiftPhaseSignature && currentPhaseSig !== lastShiftPhaseSignature) {
    lastShiftPhaseSignature = currentPhaseSig;
    renderCustomerView();
    renderAdminDashboard();
    showToast('⏱️ Đồng hồ vừa cập nhật trạng thái chốt ca / sản xuất tự động!');
  } else {
    lastShiftPhaseSignature = currentPhaseSig;
  }
}

/* ==========================================================================
   CHUYỂN ĐỔI PHÂN HỆ (CUSTOMER VIEW <-> ADMIN VIEW)
   ========================================================================== */
function switchAppMode(mode) {
  const customerView = document.getElementById('view-customer');
  const adminView = document.getElementById('view-admin');
  const btnCustomer = document.getElementById('mode-btn-customer');
  const btnAdmin = document.getElementById('mode-btn-admin');

  if (mode === 'ADMIN') {
    customerView.classList.add('hidden');
    adminView.classList.remove('hidden');
    btnCustomer.classList.remove('active');
    btnAdmin.classList.add('active-admin');
    renderAdminDashboard();
    if (state.cloudApiUrl) {
      syncFromCloudNow(true, true);
    }
  } else {
    adminView.classList.add('hidden');
    customerView.classList.remove('hidden');
    btnAdmin.classList.remove('active-admin');
    btnCustomer.classList.add('active');
    renderCustomerView();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ==========================================================================
   PHÂN HỆ 1: GIAO DIỆN ĐẶT MÓN KHÁCH HÀNG
   ========================================================================== */
function renderCustomerView() {
  ensureValidSelections();

  const activeShifts = getActiveShifts();
  if (state.customerDateMode === 'TODAY') {
    const openToday = activeShifts.find(s => checkCustomerShiftStatus(s.id, 'TODAY').isOpen);
    if (!openToday) {
      state.customerDateMode = 'TOMORROW';
    } else if (!checkCustomerShiftStatus(state.selectedShiftId, 'TODAY').isOpen) {
      state.selectedShiftId = openToday.id;
    }
  }

  renderCategoryTabs();
  renderMenuGrid();
  renderOrderPickupControls();
  renderCartSidebar();
  tickRealTimeClock();
}

function handleCustomerDateModeChange(mode) {
  state.customerDateMode = mode;
  renderOrderPickupControls();
  renderMenuGrid();
  renderCartSidebar();
  tickRealTimeClock();
}

function handleCustomerShiftChange(newShiftId) {
  state.selectedShiftId = newShiftId;
  renderOrderPickupControls();
  renderMenuGrid();
  renderCartSidebar();
  tickRealTimeClock();
}

function handleCustomerHubChange(newHubId) {
  state.selectedHubId = newHubId;
  renderOrderPickupControls();
}

function renderOrderPickupControls() {
  const nowVN = getNowVN();
  const dateModeSelect = document.getElementById('customer-date-mode-select');
  const shiftSelect = document.getElementById('customer-shift-select');
  const hubSelect = document.getElementById('customer-hub-select');
  const detailEl = document.getElementById('cutoff-detail-note');
  const hubNoteEl = document.getElementById('selected-hub-spot-note');

  const todayShort = formatShortDateVN(nowVN.isoDate);
  const tomorrowShort = formatShortDateVN(addDaysISO(nowVN.isoDate, 1));
  const activeShifts = getActiveShifts();
  const activeHubs = getActiveHubs();
  const anyOpenToday = activeShifts.some(s => checkCustomerShiftStatus(s.id, 'TODAY').isOpen);

  if (dateModeSelect) {
    dateModeSelect.innerHTML = `
      <option value="TODAY" ${state.customerDateMode === 'TODAY' ? 'selected' : ''}>
        Hôm nay (${todayShort}) ${!anyOpenToday ? '— Đã hết giờ đặt' : ''}
      </option>
      <option value="TOMORROW" ${state.customerDateMode === 'TOMORROW' ? 'selected' : ''}>
        Ngày mai (${tomorrowShort}) — Đặt sớm giữ suất
      </option>
    `;
  }

  if (shiftSelect) {
    shiftSelect.innerHTML = activeShifts.map(s =>
      `<option value="${s.id}" ${s.id === state.selectedShiftId ? 'selected' : ''}>${s.name}</option>`
    ).join('');
  }

  if (hubSelect) {
    hubSelect.innerHTML = activeHubs.map(h =>
      `<option value="${h.id}" ${h.id === state.selectedHubId ? 'selected' : ''}>📍 ${h.name}</option>`
    ).join('');
  }

  const st = checkCustomerShiftStatus(state.selectedShiftId, state.customerDateMode);
  if (detailEl) detailEl.textContent = st.detailText;

  const hub = getHubById(state.selectedHubId);
  if (hubNoteEl) hubNoteEl.textContent = hub.spotNote ? `📍 Nhận tại: ${hub.spotNote}` : '';
}

function renderCategoryTabs() {
  const categories = ['ALL', ...new Set(state.dishes.map(d => d.category))];
  const wrap = document.getElementById('customer-category-tabs');
  if (!wrap) return;
  wrap.innerHTML = categories.map(cat => {
    const label = cat === 'ALL' ? 'Tất cả' : cat;
    const isActive = state.selectedCategory === cat;
    return `<button class="cat-tab ${isActive ? 'active' : ''}" onclick="selectCategory('${cat}')">${label}</button>`;
  }).join('');
}

function selectCategory(category) {
  state.selectedCategory = category;
  renderCategoryTabs();
  renderMenuGrid();
}

function renderMenuGrid() {
  const grid = document.getElementById('customer-menu-grid');
  if (!grid) return;
  const filtered = state.dishes.filter(d =>
    state.selectedCategory === 'ALL' || d.category === state.selectedCategory
  );

  const shiftStatus = checkCustomerShiftStatus(state.selectedShiftId, state.customerDateMode);

  grid.innerHTML = filtered.map(dish => {
    const canOrder = dish.available && shiftStatus.isOpen;
    return `
      <article class="dish-card ${!dish.available ? 'sold-out' : ''}">
        <div class="dish-img-wrap">
          <img src="${dish.image}" alt="${dish.name}" class="dish-img" onerror="this.src='https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80'" />
          <div class="dish-badges-top">
            <span class="dish-pill-glass">${dish.category}</span>
            <span class="dish-cal-pill">${dish.available ? (dish.calories || '580 kcal') : 'Tạm hết'}</span>
          </div>
        </div>
        <div class="dish-body">
          <h3 class="dish-title">${dish.name}</h3>
          <p class="dish-desc">${dish.description}</p>
          <div class="dish-footer">
            <span class="dish-price">${formatVND(dish.price)}</span>
            <button
              class="btn ${canOrder ? 'btn-primary' : 'btn-outline'} btn-sm"
              onclick="addToCart('${dish.id}')"
              ${!canOrder ? 'disabled' : ''}
            >
              ${!dish.available ? 'Tạm hết' : (!shiftStatus.isOpen ? 'Đã khóa ca' : '+ Chọn món')}
            </button>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function addToCart(dishId) {
  const dish = getDishById(dishId);
  if (!dish || !dish.available) return;

  const shiftStatus = checkCustomerShiftStatus(state.selectedShiftId, state.customerDateMode);
  if (!shiftStatus.isOpen) {
    showToast('Ca nhận này đã khóa sổ! Hãy chọn Ngày mai hoặc ca khác.');
    return;
  }

  const existing = cart.find(item => item.dishId === dishId);
  if (existing) existing.quantity += 1;
  else cart.push({ dishId, quantity: 1 });
  renderCartSidebar();
  showToast(`Đã thêm "${dish.name}"`);
}

function updateCartQty(dishId, delta) {
  const idx = cart.findIndex(i => i.dishId === dishId);
  if (idx === -1) return;
  cart[idx].quantity += delta;
  if (cart[idx].quantity <= 0) cart.splice(idx, 1);
  renderCartSidebar();
}

function renderCartSidebar() {
  const listEl = document.getElementById('cart-items-container');
  const countBadge = document.getElementById('nav-cart-count');
  const totalPortionsEl = document.getElementById('cart-total-portions');
  const totalPriceEl = document.getElementById('cart-total-price');
  const submitBtn = document.getElementById('btn-submit-preorder');

  const mobileCartBar = document.getElementById('mobile-floating-cart-bar');
  const mobileCartSummary = document.getElementById('mobile-cart-summary-text');
  const mobileCartPrice = document.getElementById('mobile-cart-total-price');

  cart = cart.filter(item => Boolean(getDishById(item.dishId)));
  const totalQty = cart.reduce((acc, item) => acc + item.quantity, 0);
  if (countBadge) countBadge.textContent = totalQty;

  const shiftStatus = checkCustomerShiftStatus(state.selectedShiftId, state.customerDateMode);

  if (cart.length === 0) {
    if (listEl) {
      listEl.innerHTML = `<div style="text-align:center; padding: 0.9rem 0.5rem; color: var(--text-muted); font-size: 0.82rem; background: var(--bg-subtle); border-radius: var(--radius-xs);">Chưa có món nào. Hãy chọn món bên trái nhé!</div>`;
    }
    if (totalPortionsEl) totalPortionsEl.textContent = '0 suất';
    if (totalPriceEl) totalPriceEl.textContent = '0đ';
    if (mobileCartBar) mobileCartBar.classList.add('hidden');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Chọn món để đặt trước';
    }
    return;
  }

  let totalAmount = 0;
  if (listEl) {
    listEl.innerHTML = cart.map(item => {
      const dish = getDishById(item.dishId);
      const sub = dish.price * item.quantity;
      totalAmount += sub;
      return `
        <div class="cart-item">
          <div class="cart-item-info">
            <div class="cart-item-name">${dish.name}</div>
            <div class="cart-item-price">${formatVND(sub)}</div>
          </div>
          <div class="qty-controls">
            <button type="button" class="qty-btn" onclick="updateCartQty('${dish.id}', -1)">−</button>
            <span style="font-size:0.82rem; font-weight:700; min-width:18px; text-align:center;">${item.quantity}</span>
            <button type="button" class="qty-btn" onclick="updateCartQty('${dish.id}', 1)">+</button>
          </div>
        </div>
      `;
    }).join('');
  }

  if (totalPortionsEl) totalPortionsEl.textContent = `${totalQty} suất`;
  if (totalPriceEl) totalPriceEl.textContent = formatVND(totalAmount);
  if (mobileCartBar) mobileCartBar.classList.remove('hidden');
  if (mobileCartSummary) mobileCartSummary.textContent = `${totalQty} suất đang chọn`;
  if (mobileCartPrice) mobileCartPrice.textContent = formatVND(totalAmount);
  if (submitBtn) {
    submitBtn.disabled = !shiftStatus.isOpen;
    submitBtn.textContent = shiftStatus.isOpen
      ? `Đặt Trước Ngay • ${formatVND(totalAmount)}`
      : 'Ca Đã Khóa — Chọn Ngày Mai Hoặc Ca Khác';
  }
}

async function submitCustomerPreorder(event) {
  event.preventDefault();
  const shiftStatus = checkCustomerShiftStatus(state.selectedShiftId, state.customerDateMode);
  if (!shiftStatus.isOpen) {
    showToast('Ca nhận này đã khóa sổ! Vui lòng chọn Ngày mai hoặc ca khác.');
    return;
  }
  if (cart.length === 0) {
    showToast('Vui lòng chọn ít nhất 1 món!');
    return;
  }

  const submitBtn = document.getElementById('btn-submit-preorder');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = '⏳ Đang gửi đơn về Bếp Xanh...';
  }

  const nowVN = getNowVN();
  const serviceDate = state.customerDateMode === 'TOMORROW'
    ? addDaysISO(nowVN.isoDate, 1)
    : nowVN.isoDate;

  const customerName = document.getElementById('cust-name-input').value.trim() || 'Khách đặt trước';
  const customerPhone = document.getElementById('cust-phone-input').value.trim() || '0988776655';
  const paymentMethod = document.getElementById('cust-payment-input').value;

  const newOrder = {
    id: 'BX-' + Math.floor(1050 + Math.random() * 8900),
    serviceDate, // Đóng dấu bất biến ngày phục vụ
    orderTime: nowVN.shortTimeStr,
    customerName,
    customerPhone,
    shiftId: state.selectedShiftId,
    hubId: state.selectedHubId,
    paymentMethod,
    deliveryStatus: 'PENDING',
    items: cart.map(item => {
      const dish = getDishById(item.dishId);
      return {
        dishId: item.dishId,
        quantity: item.quantity,
        price: dish ? dish.price : 0
      };
    })
  };

  // Lưu ngay vào máy hiện tại & gửi nối đơn trực tiếp (APPEND_ORDER) lên Cloud có khóa LockService
  // -> Nhiều khách đặt cùng 1 giây KHÔNG bao giờ ghi đè mất đơn nhau và gửi nhanh gấp 5–10 lần
  state.orders.unshift(newOrder);
  knownOrderIds.add(newOrder.id);
  saveState(true);
  if (state.cloudApiUrl) {
    await appendOrderToCloud(newOrder);
  }

  const shift = getShiftById(newOrder.shiftId);
  const hub = getHubById(newOrder.hubId);
  const receiptEl = document.getElementById('last-order-receipt');
  if (receiptEl) {
    receiptEl.classList.remove('hidden');
    receiptEl.innerHTML = `
      <strong>✅ Đặt thành công mã #${newOrder.id}</strong>
      <div style="margin-top:3px; color:var(--text-secondary);">
        Nhận lúc <strong>${pad2(shift.deliveryHour)}:${pad2(shift.deliveryMinute)} ngày ${formatDateVN(serviceDate)}</strong> tại <strong>${hub.name}</strong>.
      </div>
    `;
  }

  cart = [];
  renderCustomerView();
  renderAdminDashboard();
  showToast(`Đặt món thành công! Mã đơn #${newOrder.id} đã gửi ngay về Bếp Xanh.`);
}

/* ==========================================================================
   PHÂN HỆ 2: QUẢN LÝ BẾP TINH GỌN (4 TAB TRỌNG TÂM)
   ========================================================================== */
function switchAdminTab(tabId) {
  state.adminActiveTab = tabId;
  saveState(true);
  renderAdminDashboard();
}

function renderAdminDashboard() {
  ensureValidSelections();

  const tabIds = ['TAB_ORDERS', 'TAB_MENU', 'TAB_CONFIG', 'TAB_ARCHIVE'];
  tabIds.forEach(id => {
    const btn = document.getElementById('btn-' + id);
    const pane = document.getElementById('pane-' + id);
    if (btn && pane) {
      btn.classList.toggle('active', state.adminActiveTab === id);
      pane.classList.toggle('hidden', state.adminActiveTab !== id);
    }
  });

  renderAdminKPIs();
  renderDailyProductionPlan();
  renderAdminOrdersTab();
  renderAdminMenuTab();
  renderAdminConfigTab();
  renderAdminArchiveTab();
  tickRealTimeClock();
}

function renderAdminKPIs() {
  const nowVN = getNowVN();
  const todayOrders = getTodayOrders();
  const upcomingOrders = getUpcomingOrders();
  const archivedOrders = getArchivedOrders();

  let todayPortions = 0;
  let todayRevenue = 0;
  todayOrders.forEach(o => {
    o.items.forEach(i => {
      todayPortions += i.quantity;
      todayRevenue += i.quantity * i.price;
    });
  });

  document.getElementById('kpi-today-orders').textContent = `${todayOrders.length} đơn`;
  document.getElementById('kpi-today-orders-sub').textContent =
    upcomingOrders.length > 0
      ? `Ngày ${formatShortDateVN(nowVN.isoDate)} • (+${upcomingOrders.length} đơn đặt sớm ngày tới)`
      : `Phục vụ riêng ngày ${formatDateVN(nowVN.isoDate)}`;

  document.getElementById('kpi-today-portions').textContent = `${todayPortions} suất`;
  document.getElementById('kpi-today-portions-sub').textContent = 'Tổng số suất cần nấu trong hôm nay';

  document.getElementById('kpi-today-revenue').textContent = formatVND(todayRevenue);
  document.getElementById('kpi-today-revenue-sub').textContent = 'Doanh thu đơn phục vụ hôm nay';

  document.getElementById('kpi-archive-count').textContent = `${archivedOrders.length} đơn cũ`;
  const archivedDaysCount = new Set(archivedOrders.map(o => o.serviceDate)).size;
  document.getElementById('kpi-archive-sub').textContent = `Tự động lưu trữ qua ${archivedDaysCount} ngày trước`;

  const todayBadge = document.getElementById('admin-today-orders-badge');
  const archiveBadge = document.getElementById('admin-archive-tab-badge');
  if (todayBadge) todayBadge.textContent = todayOrders.length;
  if (archiveBadge) archiveBadge.textContent = archivedOrders.length;
}

/* ==========================================================================
   TAB 1A: TIẾN ĐỘ & MỐC THỜI GIAN CA HÔM NAY (GỌN GÀNG, KHÔNG LẶP THÔNG TIN)
   ========================================================================== */
function renderDailyProductionPlan() {
  const nowVN = getNowVN();
  const grid = document.getElementById('daily-production-plan-grid');
  const dateLabel = document.getElementById('today-plan-date-label');
  if (dateLabel) dateLabel.textContent = formatDateVN(nowVN.isoDate);
  if (!grid) return;

  const todayOrders = getTodayOrders();

  grid.innerHTML = state.shifts.map(shift => {
    const live = getShiftLivePhase(shift, nowVN);
    const shiftOrders = todayOrders.filter(o => o.shiftId === shift.id);
    const pendingOrders = shiftOrders.filter(o => o.deliveryStatus !== 'DELIVERED').length;
    const totalPortions = shiftOrders.reduce((acc, o) => acc + o.items.reduce((s, i) => s + i.quantity, 0), 0);

    let statusExtraText = '';
    if (live.phase === 'OPEN') {
      statusExtraText = ` (Còn ${formatSecondsHMS(live.remainingSec)})`;
    } else if (live.phase === 'PRODUCING') {
      statusExtraText = ` (Còn ${formatSecondsHMS(live.productionRemainingSec)} tới giờ giao)`;
    }

    return `
      <div class="plan-shift-card ${live.cardClass}">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem; flex-wrap:wrap;">
          <div>
            <h4 style="font-size:1.02rem; font-weight:800; color:var(--green-900);">${shift.name}</h4>
            <div style="font-size:0.76rem; color:var(--text-secondary); margin-top:2px;">
              Tổng ca: <strong style="color:var(--orange-600);">${totalPortions} suất</strong> (${shiftOrders.length} đơn • ⏳ ${pendingOrders} chờ giao)
            </div>
          </div>
          <span class="badge ${live.badgeClass}">${live.label}${statusExtraText}</span>
        </div>

        <!-- 4 mốc thời gian cốt lõi: Chốt sổ (= Bắt đầu làm) -> Thời gian thực hiện -> Giờ bắt đầu giao -> Xong ca -->
        <div class="plan-milestones-row">
          <div class="plan-milestone-box">
            <div class="plan-milestone-label">1. Chốt sổ & Làm từ</div>
            <div class="plan-milestone-time">${live.cutoffStr}</div>
          </div>
          <div class="plan-milestone-box" style="background:var(--orange-50); border-color:var(--orange-200);">
            <div class="plan-milestone-label" style="color:var(--orange-700);">2. Thời gian làm</div>
            <div class="plan-milestone-time" style="color:var(--orange-600);">${live.productionDurationLabel}</div>
          </div>
          <div class="plan-milestone-box" style="background:var(--green-50); border-color:var(--green-200);">
            <div class="plan-milestone-label" style="color:var(--green-800);">3. Giờ giao hàng</div>
            <div class="plan-milestone-time" style="color:var(--green-700);">${live.deliveryStr}</div>
          </div>
          <div class="plan-milestone-box">
            <div class="plan-milestone-label">4. Xong ca</div>
            <div class="plan-milestone-time">${live.endStr}</div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

/* ==========================================================================
   TAB 1B: DANH SÁCH ĐƠN TRONG NGÀY (LỌC ĐỊA ĐIỂM + XÁC NHẬN ĐÃ GIAO THÀNH CÔNG)
   ========================================================================== */
function getCurrentlyFilteredAdminOrders() {
  const scopeSelect = document.getElementById('admin-orders-day-scope');
  const shiftSelect = document.getElementById('admin-orders-filter-select');
  const hubSelect = document.getElementById('admin-orders-hub-filter');
  const statusSelect = document.getElementById('admin-orders-status-filter');

  const scope = scopeSelect ? scopeSelect.value : 'TODAY';
  const shiftFilter = shiftSelect ? (shiftSelect.value || 'ALL') : (state.adminOrdersFilter || 'ALL');
  const hubFilter = hubSelect ? (hubSelect.value || 'ALL') : (state.adminOrdersHubFilter || 'ALL');
  const statusFilter = statusSelect ? (statusSelect.value || 'PENDING') : (state.adminOrdersStatusFilter || 'PENDING');

  const baseOrders = scope === 'UPCOMING' ? getUpcomingOrders() : getTodayOrders();
  const byShift = shiftFilter === 'ALL' ? baseOrders : baseOrders.filter(o => o.shiftId === shiftFilter);
  const byHub = hubFilter === 'ALL' ? byShift : byShift.filter(o => o.hubId === hubFilter);

  let finalOrders = byHub;
  if (statusFilter === 'PENDING') {
    finalOrders = byHub.filter(o => o.deliveryStatus !== 'DELIVERED');
  } else if (statusFilter === 'DELIVERED') {
    finalOrders = byHub.filter(o => o.deliveryStatus === 'DELIVERED');
  } else {
    // Chế độ "Tất cả": luôn xếp đơn Chưa giao lên đầu, đơn Đã giao xong xuống dưới để không bị lẫn
    finalOrders = [...byHub].sort((a, b) => {
      const aDone = a.deliveryStatus === 'DELIVERED' ? 1 : 0;
      const bDone = b.deliveryStatus === 'DELIVERED' ? 1 : 0;
      return aDone - bDone;
    });
  }

  return { scope, baseOrders, byShift, byHub, finalOrders, shiftFilter, hubFilter, statusFilter };
}

function renderAdminOrdersTab() {
  const tbody = document.getElementById('admin-orders-tbody');
  const countEl = document.getElementById('admin-orders-count');
  const shiftSelect = document.getElementById('admin-orders-filter-select');
  const hubSelect = document.getElementById('admin-orders-hub-filter');
  const statusSelect = document.getElementById('admin-orders-status-filter');
  const bulkBtn = document.getElementById('btn-mark-filtered-delivered');
  if (!tbody) return;

  const scopeSelect = document.getElementById('admin-orders-day-scope');
  const scope = scopeSelect ? scopeSelect.value : 'TODAY';
  const baseOrders = scope === 'UPCOMING' ? getUpcomingOrders() : getTodayOrders();

  // 1. Nạp danh sách Ca nhận
  if (shiftSelect) {
    const curShift = shiftSelect.value || state.adminOrdersFilter || 'ALL';
    shiftSelect.innerHTML = [
      `<option value="ALL" ${curShift === 'ALL' ? 'selected' : ''}>Tất cả các ca (${baseOrders.length} đơn)</option>`,
      ...state.shifts.map(s => {
        const cnt = baseOrders.filter(o => o.shiftId === s.id).length;
        return `<option value="${s.id}" ${curShift === s.id ? 'selected' : ''}>${s.shortName} (${cnt} đơn)</option>`;
      })
    ].join('');
    state.adminOrdersFilter = shiftSelect.value;
  }

  const byShift = state.adminOrdersFilter === 'ALL'
    ? baseOrders
    : baseOrders.filter(o => o.shiftId === state.adminOrdersFilter);

  // 2. Nạp danh sách Địa điểm nhận hàng (kèm số đơn chưa giao / tổng đơn tại điểm đó)
  if (hubSelect) {
    const curHub = hubSelect.value || state.adminOrdersHubFilter || 'ALL';
    hubSelect.innerHTML = [
      `<option value="ALL" ${curHub === 'ALL' ? 'selected' : ''}>Tất cả địa điểm (${byShift.length} đơn)</option>`,
      ...state.hubs.map(h => {
        const atHub = byShift.filter(o => o.hubId === h.id);
        const pendingAtHub = atHub.filter(o => o.deliveryStatus !== 'DELIVERED').length;
        return `<option value="${h.id}" ${curHub === h.id ? 'selected' : ''}>📍 ${h.name} (${pendingAtHub} chờ / ${atHub.length} đơn)</option>`;
      })
    ].join('');
    state.adminOrdersHubFilter = hubSelect.value;
  }

  // 3. Lưu lại lựa chọn Trạng thái giao hàng
  if (statusSelect) {
    if (!statusSelect.dataset.initialized) {
      statusSelect.value = state.adminOrdersStatusFilter || 'PENDING';
      statusSelect.dataset.initialized = '1';
    }
    state.adminOrdersStatusFilter = statusSelect.value;
  }

  const { byHub, finalOrders } = getCurrentlyFilteredAdminOrders();
  const pendingInGroup = byHub.filter(o => o.deliveryStatus !== 'DELIVERED').length;
  const deliveredInGroup = byHub.filter(o => o.deliveryStatus === 'DELIVERED').length;

  if (countEl) {
    countEl.textContent = `Hiển thị ${finalOrders.length} đơn • (⏳ ${pendingInGroup} chưa giao / ✅ ${deliveredInGroup} đã giao)`;
  }

  if (bulkBtn) {
    const pendingVisible = finalOrders.filter(o => o.deliveryStatus !== 'DELIVERED').length;
    if (pendingVisible > 0) {
      bulkBtn.classList.remove('hidden');
      bulkBtn.textContent = `✅ Xác nhận đã giao hết (${pendingVisible} đơn)`;
    } else {
      bulkBtn.classList.add('hidden');
    }
  }

  if (finalOrders.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:1.45rem;">
      ${state.adminOrdersStatusFilter === 'PENDING' && deliveredInGroup > 0
        ? `🎉 Tuyệt vời! Toàn bộ <strong>${deliveredInGroup} đơn</strong> trong mục lọc này đều đã được xác nhận giao thành công! (Đổi bộ lọc sang "✅ Đã giao thành công" nếu muốn xem lại).`
        : 'Không có đơn hàng nào khớp với bộ lọc Ngày / Ca / Địa điểm đang chọn.'}
    </td></tr>`;
    return;
  }

  tbody.innerHTML = finalOrders.map(order => {
    const shift = getShiftById(order.shiftId);
    const hub = getHubById(order.hubId);
    const itemsDesc = order.items.map(i => `${getDishById(i.dishId)?.name || 'Món'} (x${i.quantity})`).join(', ');
    const total = order.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const isDelivered = order.deliveryStatus === 'DELIVERED';
    const isNewRow = !isDelivered && newlyArrivedOrderIds.has(order.id);

    const rowClass = isDelivered ? 'order-row-delivered' : (isNewRow ? 'order-row-new' : '');

    const actionHtml = isDelivered
      ? `
        <div style="display:flex; align-items:center; gap:0.35rem; flex-wrap:wrap;">
          <span class="badge badge-green">✅ Đã giao xong</span>
          <button type="button" class="btn btn-outline btn-xs" title="Đưa lại về trạng thái Chưa giao" onclick="toggleOrderDeliveryStatus('${order.id}', 'PENDING')">↩️</button>
        </div>
      `
      : `
        <button type="button" class="btn btn-primary btn-sm" onclick="toggleOrderDeliveryStatus('${order.id}', 'DELIVERED')">
          ✅ Xác nhận đã giao
        </button>
      `;

    return `
      <tr class="${rowClass}">
        <td data-label="Mã đơn">
          <div>
            <strong>${order.id}</strong>${isNewRow ? '<span class="badge-new-pulse">MỚI</span>' : ''}
            <div style="font-size:0.73rem; color:var(--text-muted); font-family:var(--font-mono);">Đặt lúc ${order.orderTime}</div>
          </div>
        </td>
        <td data-label="Khách hàng">
          <div>
            <strong>${order.customerName}</strong>
            <div style="font-size:0.75rem; color:var(--text-secondary);">📞 ${order.customerPhone}</div>
          </div>
        </td>
        <td data-label="Ngày & Ca nhận">
          <div>
            <div style="font-family:var(--font-mono); font-size:0.75rem; font-weight:700; color:var(--green-800); margin-bottom:2px;">${formatDateVN(order.serviceDate)}</div>
            <span class="badge badge-green">${shift.shortName}</span>
          </div>
        </td>
        <td data-label="Địa điểm giao">
          <div>
            <strong>${hub.name}</strong>
            <div style="font-size:0.73rem; color:var(--text-muted);">${hub.spotNote || ''}</div>
          </div>
        </td>
        <td data-label="Chi tiết món"><div>${itemsDesc}</div></td>
        <td data-label="Tổng tiền">
          <div>
            <strong style="color:var(--orange-600); font-family:var(--font-mono);">${formatVND(total)}</strong>
            <div style="font-size:0.71rem; color:var(--text-muted);">${order.paymentMethod}</div>
          </div>
        </td>
        <td data-label="Xác nhận giao" class="td-action-cell">${actionHtml}</td>
      </tr>
    `;
  }).join('');
}

function toggleOrderDeliveryStatus(orderId, newStatus) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) return;
  order.deliveryStatus = newStatus;

  if (newStatus === 'DELIVERED') {
    newlyArrivedOrderIds.delete(orderId);
    unreadNewOrders = unreadNewOrders.filter(o => o.id !== orderId);
    renderNewOrderNotifications();
  }

  saveState(true);
  if (state.cloudApiUrl) {
    updateOrderStatusOnCloud([orderId], newStatus);
  }
  renderAdminKPIs();
  renderDailyProductionPlan();
  renderAdminOrdersTab();
  showToast(
    newStatus === 'DELIVERED'
      ? `✅ Đã xác nhận giao thành công đơn #${order.id} (${order.customerName})!`
      : `↩️ Đã chuyển đơn #${order.id} về trạng thái Chưa giao.`
  );
}

function markAllFilteredOrdersDelivered() {
  const { finalOrders } = getCurrentlyFilteredAdminOrders();
  const pendingList = finalOrders.filter(o => o.deliveryStatus !== 'DELIVERED');
  if (pendingList.length === 0) return;

  const updatedIds = [];
  pendingList.forEach(o => {
    o.deliveryStatus = 'DELIVERED';
    updatedIds.push(o.id);
    newlyArrivedOrderIds.delete(o.id);
    unreadNewOrders = unreadNewOrders.filter(u => u.id !== o.id);
  });

  saveState(true);
  if (state.cloudApiUrl) {
    updateOrderStatusOnCloud(updatedIds, 'DELIVERED');
  }
  renderNewOrderNotifications();
  renderAdminKPIs();
  renderDailyProductionPlan();
  renderAdminOrdersTab();
  showToast(`✅ Đã xác nhận giao thành công toàn bộ ${pendingList.length} đơn đang lọc!`);
}

/* ==========================================================================
   TAB 2: QUẢN LÝ THỰC ĐƠN & HÌNH ẢNH
   ========================================================================== */
function renderAdminMenuTab() {
  const tbody = document.getElementById('admin-menu-tbody');
  if (!tbody) return;
  tbody.innerHTML = state.dishes.map(dish => `
    <tr>
      <td data-label="Hình ảnh">
        <img src="${dish.image}" alt="${dish.name}" style="width:68px; height:50px; object-fit:cover; border-radius:8px; border:1px solid var(--border-color);" onerror="this.src='https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80'" />
      </td>
      <td data-label="Tên món">
        <div>
          <strong>${dish.name}</strong>
          <div style="font-size:0.75rem; color:var(--text-secondary); max-width:300px;">${dish.description}</div>
        </div>
      </td>
      <td data-label="Danh mục"><span class="badge badge-green">${dish.category}</span></td>
      <td data-label="Giá bán"><strong style="color:var(--orange-600); font-family:var(--font-mono);">${formatVND(dish.price)}</strong></td>
      <td data-label="Trạng thái">
        <button class="badge ${dish.available ? 'badge-green' : 'badge-danger'}" style="border:none; cursor:pointer;" onclick="toggleDishAvailability('${dish.id}')">
          ${dish.available ? '🟢 Đang mở bán' : '🔴 Tạm ngưng'}
        </button>
      </td>
      <td data-label="Thao tác" class="td-action-cell">
        <button class="btn btn-outline btn-sm" onclick="startEditDish('${dish.id}')">✏️ Sửa & Đổi ảnh</button>
      </td>
    </tr>
  `).join('');

  renderPresetThumbnails();
}

function renderPresetThumbnails() {
  const container = document.getElementById('admin-preset-thumbs');
  if (!container) return;
  const currentUrl = document.getElementById('dish-image-url-input').value;
  container.innerHTML = PRESET_IMAGES.map(p => `
    <button type="button" class="preset-thumb-btn ${currentUrl === p.url ? 'selected' : ''}" title="${p.label}" onclick="selectPresetImage('${p.url}')">
      <img src="${p.url}" alt="${p.label}" />
    </button>
  `).join('');
}

function selectPresetImage(url) {
  document.getElementById('dish-image-url-input').value = url;
  document.getElementById('dish-image-preview').src = url;
  renderPresetThumbnails();
}

function handleImageUrlInput(url) {
  if (url && url.trim()) document.getElementById('dish-image-preview').src = url.trim();
  renderPresetThumbnails();
}

function handleLocalImageUpload(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    document.getElementById('dish-image-url-input').value = e.target.result;
    document.getElementById('dish-image-preview').src = e.target.result;
    showToast('Đã tải ảnh lên! Nhấn Lưu để đồng bộ ngay.');
  };
  reader.readAsDataURL(file);
}

function startEditDish(dishId) {
  const dish = getDishById(dishId);
  if (!dish) return;
  state.editingDishId = dish.id;
  document.getElementById('dish-form-title').textContent = `Cập nhật món: ${dish.name}`;
  document.getElementById('dish-name-input').value = dish.name;
  document.getElementById('dish-category-input').value = dish.category;
  document.getElementById('dish-price-input').value = dish.price;
  document.getElementById('dish-calories-input').value = dish.calories || '600 kcal';
  document.getElementById('dish-desc-input').value = dish.description;
  document.getElementById('dish-available-input').checked = dish.available;
  document.getElementById('dish-image-url-input').value = dish.image;
  document.getElementById('dish-image-preview').src = dish.image;
  renderPresetThumbnails();
}

function resetDishForm() {
  state.editingDishId = null;
  const titleEl = document.getElementById('dish-form-title');
  if (!titleEl) return;
  titleEl.textContent = 'Thêm món ăn mới vào thực đơn';
  document.getElementById('dish-name-input').value = '';
  document.getElementById('dish-category-input').value = 'Cơm Đầy Đặn';
  document.getElementById('dish-price-input').value = 45000;
  document.getElementById('dish-calories-input').value = '610 kcal';
  document.getElementById('dish-desc-input').value = '';
  document.getElementById('dish-available-input').checked = true;
  document.getElementById('dish-image-url-input').value = PRESET_IMAGES[0].url;
  document.getElementById('dish-image-preview').src = PRESET_IMAGES[0].url;
  renderPresetThumbnails();
}

function saveDishForm(event) {
  event.preventDefault();
  const name = document.getElementById('dish-name-input').value.trim();
  const category = document.getElementById('dish-category-input').value.trim() || 'Cơm Đầy Đặn';
  const price = Number(document.getElementById('dish-price-input').value) || 40000;
  const calories = document.getElementById('dish-calories-input').value.trim() || '600 kcal';
  const description = document.getElementById('dish-desc-input').value.trim();
  const available = document.getElementById('dish-available-input').checked;
  const image = document.getElementById('dish-image-url-input').value.trim() || PRESET_IMAGES[0].url;
  if (!name) return;

  if (state.editingDishId) {
    const existing = getDishById(state.editingDishId);
    if (existing) Object.assign(existing, { name, category, price, calories, description, available, image });
    showToast(`Đã cập nhật món "${name}"!`);
  } else {
    state.dishes.push({
      id: 'DISH_' + Date.now().toString().slice(-4),
      name,
      category,
      price,
      calories,
      available,
      description,
      image
    });
    showToast(`Đã thêm món "${name}" vào thực đơn!`);
  }

  saveState();
  resetDishForm();
  renderAdminDashboard();
  renderCustomerView();
}

function toggleDishAvailability(dishId) {
  const dish = getDishById(dishId);
  if (!dish) return;
  dish.available = !dish.available;
  saveState();
  renderAdminDashboard();
  renderCustomerView();
}

/* ==========================================================================
   TAB 3: THIẾT LẬP LINH ĐỘNG CA NHẬN HÀNG & ĐỊA ĐIỂM GIAO
   ========================================================================== */
function renderAdminConfigTab() {
  const shiftsTbody = document.getElementById('admin-shifts-tbody');
  const hubsTbody = document.getElementById('admin-hubs-config-tbody');

  if (shiftsTbody) {
    shiftsTbody.innerHTML = state.shifts.map(s => {
      const cutoffStr = `${pad2(s.cutoffHour)}:${pad2(s.cutoffMinute)}`;
      const deliveryStr = `${pad2(s.deliveryHour)}:${pad2(s.deliveryMinute)}`;
      const endStr = `${pad2(s.endHour ?? s.deliveryHour)}:${pad2(s.endMinute ?? 30)}`;
      const prodMins = Number(s.productionMinutes) || Math.max(15, (s.deliveryHour * 60 + s.deliveryMinute) - (s.cutoffHour * 60 + s.cutoffMinute));
      const isActive = s.active !== false;
      return `
        <tr>
          <td data-label="Tên ca">
            <div>
              <strong>${s.name}</strong>
              <div style="font-size:0.73rem; color:var(--text-muted);">Nhãn gọn: ${s.shortName}</div>
            </div>
          </td>
          <td data-label="Khung giờ" style="font-family:var(--font-mono); font-size:0.77rem;">
            <div>
              <div>
                <span style="color:var(--orange-600); font-weight:700;">Chốt/Làm: ${cutoffStr}</span>
                • <span class="badge badge-orange" style="font-size:0.68rem;">⏱️ ${formatDurationVN(prodMins)}</span>
              </div>
              <div style="margin-top:2px; color:var(--green-800);">
                Giao: <strong>${deliveryStr}</strong> → Xong: <strong>${endStr}</strong>
              </div>
            </div>
          </td>
          <td data-label="Trạng thái">
            <button type="button" class="badge ${isActive ? 'badge-green' : 'badge-danger'}" style="border:none; cursor:pointer;" onclick="toggleShiftActive('${s.id}')">
              ${isActive ? '🟢 Đang mở' : '⚪ Tạm ẩn'}
            </button>
          </td>
          <td data-label="Thao tác" class="td-action-cell">
            <div style="display:flex; gap:0.3rem;">
              <button type="button" class="btn btn-outline btn-sm" onclick="startEditShift('${s.id}')">✏️ Sửa</button>
              <button type="button" class="btn btn-outline btn-sm" onclick="deleteShift('${s.id}')">🗑️</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  if (hubsTbody) {
    hubsTbody.innerHTML = state.hubs.map(h => {
      const isActive = h.active !== false;
      return `
        <tr>
          <td data-label="Địa điểm">
            <div>
              <strong>${h.name}</strong>
              <div style="font-size:0.73rem; color:var(--green-700); font-weight:600;">🏫 ${h.university}</div>
            </div>
          </td>
          <td data-label="Vị trí nhận" style="font-size:0.76rem;">
            <div>
              <div>📍 ${h.spotNote}</div>
              <span class="badge badge-orange" style="margin-top:3px;">🛵 Đi ${h.travelMinutes || 12} phút</span>
            </div>
          </td>
          <td data-label="Trạng thái">
            <button type="button" class="badge ${isActive ? 'badge-green' : 'badge-danger'}" style="border:none; cursor:pointer;" onclick="toggleHubActive('${h.id}')">
              ${isActive ? '🟢 Đang mở' : '⚪ Tạm ẩn'}
            </button>
          </td>
          <td data-label="Thao tác" class="td-action-cell">
            <div style="display:flex; gap:0.3rem;">
              <button type="button" class="btn btn-outline btn-sm" onclick="startEditHub('${h.id}')">✏️ Sửa</button>
              <button type="button" class="btn btn-outline btn-sm" onclick="deleteHub('${h.id}')">🗑️</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }
}

function syncCutoffFromDeliveryAndDuration() {
  const deliveryEl = document.getElementById('shift-delivery-time');
  const durationEl = document.getElementById('shift-production-mins');
  const cutoffEl = document.getElementById('shift-cutoff-time');
  const endEl = document.getElementById('shift-end-time');
  if (!deliveryEl || !deliveryEl.value) return;

  const delMins = timeToMinutes(deliveryEl.value);
  const prodMins = Math.max(15, Number(durationEl ? durationEl.value : 150) || 150);
  if (cutoffEl) cutoffEl.value = minutesToTimeStr(delMins - prodMins);
  if (endEl && !state.editingShiftId) endEl.value = minutesToTimeStr(delMins + 30);
}

function syncDurationFromTimes() {
  const deliveryEl = document.getElementById('shift-delivery-time');
  const cutoffEl = document.getElementById('shift-cutoff-time');
  const durationEl = document.getElementById('shift-production-mins');
  if (!deliveryEl?.value || !cutoffEl?.value || !durationEl) return;

  const cutMins = timeToMinutes(cutoffEl.value);
  const delMins = timeToMinutes(deliveryEl.value);
  const diff = delMins >= cutMins ? (delMins - cutMins) : (1440 - cutMins + delMins);
  if (diff >= 15) {
    durationEl.value = diff;
  }
}

function startEditShift(shiftId) {
  const s = state.shifts.find(x => x.id === shiftId);
  if (!s) return;
  state.editingShiftId = s.id;
  const prodMins = Number(s.productionMinutes) || Math.max(15, (s.deliveryHour * 60 + s.deliveryMinute) - (s.cutoffHour * 60 + s.cutoffMinute));
  document.getElementById('shift-form-title').textContent = `✏️ Sửa ca: ${s.shortName}`;
  document.getElementById('shift-name-input').value = s.name;
  document.getElementById('shift-short-input').value = s.shortName;
  document.getElementById('shift-cutoff-time').value = `${pad2(s.cutoffHour)}:${pad2(s.cutoffMinute)}`;
  document.getElementById('shift-production-mins').value = prodMins;
  document.getElementById('shift-delivery-time').value = `${pad2(s.deliveryHour)}:${pad2(s.deliveryMinute)}`;
  document.getElementById('shift-end-time').value = `${pad2(s.endHour ?? s.deliveryHour)}:${pad2(s.endMinute ?? 30)}`;
  document.getElementById('shift-active-input').checked = s.active !== false;
}

function resetShiftForm() {
  state.editingShiftId = null;
  const titleEl = document.getElementById('shift-form-title');
  if (!titleEl) return;
  titleEl.textContent = '+ Thêm ca nhận hàng mới';
  document.getElementById('shift-name-input').value = '';
  document.getElementById('shift-short-input').value = '';
  document.getElementById('shift-cutoff-time').value = '14:00';
  document.getElementById('shift-production-mins').value = 150;
  document.getElementById('shift-delivery-time').value = '16:30';
  document.getElementById('shift-end-time').value = '17:00';
  document.getElementById('shift-active-input').checked = true;
}

function saveShiftForm(event) {
  event.preventDefault();
  const name = document.getElementById('shift-name-input').value.trim();
  const shortName = document.getElementById('shift-short-input').value.trim() || name;
  const [cutoffHour, cutoffMinute] = (document.getElementById('shift-cutoff-time').value || '09:00').split(':').map(Number);
  const [deliveryHour, deliveryMinute] = (document.getElementById('shift-delivery-time').value || '11:30').split(':').map(Number);
  const [endHour, endMinute] = (document.getElementById('shift-end-time').value || '12:00').split(':').map(Number);
  const productionMinutes = Math.max(15, Number(document.getElementById('shift-production-mins').value) || 150);
  const active = document.getElementById('shift-active-input').checked;
  if (!name) return;

  if (state.editingShiftId) {
    const ex = state.shifts.find(s => s.id === state.editingShiftId);
    if (ex) Object.assign(ex, { name, shortName, cutoffHour, cutoffMinute, productionMinutes, deliveryHour, deliveryMinute, endHour, endMinute, active });
    showToast(`Đã cập nhật "${shortName}" (Thời gian làm: ${formatDurationVN(productionMinutes)})!`);
  } else {
    state.shifts.push({
      id: 'SHIFT_' + Date.now().toString().slice(-5),
      name, shortName, cutoffHour, cutoffMinute, productionMinutes, deliveryHour, deliveryMinute, endHour, endMinute, active
    });
    showToast(`Đã thêm ca nhận "${shortName}" (Thời gian làm: ${formatDurationVN(productionMinutes)})!`);
  }

  ensureValidSelections();
  saveState();
  resetShiftForm();
  renderAdminDashboard();
  renderCustomerView();
}

function toggleShiftActive(shiftId) {
  const s = state.shifts.find(x => x.id === shiftId);
  if (!s) return;
  if (s.active !== false && state.shifts.filter(x => x.active !== false).length <= 1) {
    showToast('Cần giữ lại ít nhất 1 ca nhận hàng đang mở!');
    return;
  }
  s.active = s.active === false;
  ensureValidSelections();
  saveState();
  renderAdminDashboard();
  renderCustomerView();
}

function deleteShift(shiftId) {
  if (state.shifts.length <= 1) return showToast('Không thể xóa hết ca nhận!');
  state.shifts = state.shifts.filter(s => s.id !== shiftId);
  ensureValidSelections();
  saveState();
  resetShiftForm();
  renderAdminDashboard();
  renderCustomerView();
}

function startEditHub(hubId) {
  const h = state.hubs.find(x => x.id === hubId);
  if (!h) return;
  state.editingHubId = h.id;
  document.getElementById('hub-form-title').textContent = `✏️ Sửa điểm: ${h.name}`;
  document.getElementById('hub-name-input').value = h.name;
  document.getElementById('hub-uni-input').value = h.university || '';
  document.getElementById('hub-spot-input').value = h.spotNote || '';
  document.getElementById('hub-travel-input').value = h.travelMinutes || 12;
  document.getElementById('hub-active-input').checked = h.active !== false;
}

function resetHubForm() {
  state.editingHubId = null;
  const titleEl = document.getElementById('hub-form-title');
  if (!titleEl) return;
  titleEl.textContent = '+ Thêm địa điểm nhận hàng mới';
  document.getElementById('hub-name-input').value = '';
  document.getElementById('hub-uni-input').value = '';
  document.getElementById('hub-spot-input').value = '';
  document.getElementById('hub-travel-input').value = 15;
  document.getElementById('hub-active-input').checked = true;
}

function saveHubForm(event) {
  event.preventDefault();
  const name = document.getElementById('hub-name-input').value.trim();
  const university = document.getElementById('hub-uni-input').value.trim() || 'Điểm tập kết';
  const spotNote = document.getElementById('hub-spot-input').value.trim();
  const travelMinutes = Math.max(1, Number(document.getElementById('hub-travel-input').value) || 12);
  const active = document.getElementById('hub-active-input').checked;
  if (!name) return;

  if (state.editingHubId) {
    const ex = state.hubs.find(h => h.id === state.editingHubId);
    if (ex) Object.assign(ex, { name, university, spotNote, travelMinutes, active });
    showToast(`Đã cập nhật "${name}"!`);
  } else {
    state.hubs.push({
      id: 'HUB_' + Date.now().toString().slice(-5),
      name, university, spotNote, travelMinutes, active
    });
    showToast(`Đã thêm điểm nhận "${name}"!`);
  }

  ensureValidSelections();
  saveState();
  resetHubForm();
  renderAdminDashboard();
  renderCustomerView();
}

function toggleHubActive(hubId) {
  const h = state.hubs.find(x => x.id === hubId);
  if (!h) return;
  if (h.active !== false && state.hubs.filter(x => x.active !== false).length <= 1) {
    showToast('Cần giữ lại ít nhất 1 địa điểm đang mở!');
    return;
  }
  h.active = h.active === false;
  ensureValidSelections();
  saveState();
  renderAdminDashboard();
  renderCustomerView();
}

function deleteHub(hubId) {
  if (state.hubs.length <= 1) return showToast('Không thể xóa hết địa điểm nhận!');
  state.hubs = state.hubs.filter(h => h.id !== hubId);
  ensureValidSelections();
  saveState();
  resetHubForm();
  renderAdminDashboard();
  renderCustomerView();
}

/* ==========================================================================
   TAB 4: KHO DỮ LIỆU LỊCH SỬ (TỰ ĐỘNG CHỨA MỌI ĐƠN NGÀY CŨ)
   ========================================================================== */
function clearArchiveDateFilter() {
  const fromEl = document.getElementById('archive-from-date');
  const toEl = document.getElementById('archive-to-date');
  if (fromEl) fromEl.value = '';
  if (toEl) toEl.value = '';
  renderAdminArchiveTab();
}

function filterArchiveToSingleDay(isoDate) {
  const fromEl = document.getElementById('archive-from-date');
  const toEl = document.getElementById('archive-to-date');
  if (fromEl) fromEl.value = isoDate;
  if (toEl) toEl.value = isoDate;
  renderAdminArchiveTab();
}

function getFilteredArchivedOrders() {
  const allArchived = getArchivedOrders();
  const fromVal = document.getElementById('archive-from-date')?.value || '';
  const toVal = document.getElementById('archive-to-date')?.value || '';

  return allArchived.filter(o => {
    if (fromVal && o.serviceDate < fromVal) return false;
    if (toVal && o.serviceDate > toVal) return false;
    return true;
  }).sort((a, b) => b.serviceDate.localeCompare(a.serviceDate) || b.orderTime.localeCompare(a.orderTime));
}

function renderAdminArchiveTab() {
  const summaryEl = document.getElementById('archive-summary-cards');
  const breakdownEl = document.getElementById('archive-daily-breakdown');
  const tbody = document.getElementById('admin-archive-tbody');
  if (!tbody) return;

  const allArchived = getArchivedOrders();
  const filtered = getFilteredArchivedOrders();

  let totalPortions = 0;
  let totalRevenue = 0;
  const dishStats = {};
  const hubStats = {};

  filtered.forEach(o => {
    hubStats[o.hubId] = (hubStats[o.hubId] || 0) + 1;
    o.items.forEach(i => {
      totalPortions += i.quantity;
      totalRevenue += i.quantity * i.price;
      dishStats[i.dishId] = (dishStats[i.dishId] || 0) + i.quantity;
    });
  });

  const topDishEntry = Object.entries(dishStats).sort((a, b) => b[1] - a[1])[0];
  const topDishText = topDishEntry
    ? `${getDishById(topDishEntry[0])?.name || topDishEntry[0]} (${topDishEntry[1]} suất)`
    : 'Chưa có dữ liệu';

  const topHubEntry = Object.entries(hubStats).sort((a, b) => b[1] - a[1])[0];
  const topHubText = topHubEntry
    ? `${getHubById(topHubEntry[0])?.name || topHubEntry[0]} (${topHubEntry[1]} đơn)`
    : 'Chưa có dữ liệu';

  if (summaryEl) {
    summaryEl.innerHTML = `
      <div class="archive-stat-box">
        <div class="kpi-label">Đơn trong khoảng lọc</div>
        <div class="kpi-value" style="font-size:1.25rem;">${filtered.length} đơn</div>
        <div class="kpi-sub">Tổng toàn kho: ${allArchived.length} đơn cũ</div>
      </div>
      <div class="archive-stat-box">
        <div class="kpi-label">Tổng suất đã phục vụ</div>
        <div class="kpi-value" style="font-size:1.25rem;">${totalPortions} suất</div>
        <div class="kpi-sub">Dữ liệu thực tế tích lũy</div>
      </div>
      <div class="archive-stat-box">
        <div class="kpi-label">Doanh thu lưu kho</div>
        <div class="kpi-value" style="font-size:1.25rem; color:var(--orange-600);">${formatVND(totalRevenue)}</div>
        <div class="kpi-sub">Đã chốt tự động theo ngày</div>
      </div>
      <div class="archive-stat-box">
        <div class="kpi-label">Món bán chạy nhất</div>
        <div style="font-weight:800; font-size:0.84rem; color:var(--green-900); margin-top:0.2rem;">🏆 ${topDishText}</div>
        <div style="font-size:0.72rem; color:var(--text-secondary); margin-top:0.2rem;">📍 Đông nhất: ${topHubText}</div>
      </div>
    `;
  }

  if (breakdownEl) {
    const byDate = {};
    allArchived.forEach(o => {
      if (!byDate[o.serviceDate]) byDate[o.serviceDate] = { orders: 0, portions: 0, rev: 0 };
      byDate[o.serviceDate].orders += 1;
      o.items.forEach(i => {
        byDate[o.serviceDate].portions += i.quantity;
        byDate[o.serviceDate].rev += i.quantity * i.price;
      });
    });
    const datesSorted = Object.keys(byDate).sort((a, b) => b.localeCompare(a));

    breakdownEl.innerHTML = datesSorted.length === 0 ? '' : `
      <div style="font-size:0.78rem; font-weight:700; color:var(--text-secondary); margin-bottom:0.45rem;">
        📆 Chọn nhanh từng ngày đã lưu kho:
      </div>
      <div class="archive-day-chips">
        ${datesSorted.map(d => `
          <button type="button" class="archive-day-chip" onclick="filterArchiveToSingleDay('${d}')">
            <strong>📅 ${formatDateVN(d)}</strong> • ${byDate[d].orders} đơn (${byDate[d].portions} suất) • <span style="color:var(--orange-700); font-weight:700;">${formatVND(byDate[d].rev)}</span>
          </button>
        `).join('')}
      </div>
    `;
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:1.4rem;">Không có đơn lưu trữ nào trong khoảng ngày đã chọn.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(order => {
    const shift = getShiftById(order.shiftId);
    const hub = getHubById(order.hubId);
    const itemsDesc = order.items.map(i => `${getDishById(i.dishId)?.name || 'Món'} (x${i.quantity})`).join(', ');
    const total = order.items.reduce((s, i) => s + i.price * i.quantity, 0);

    return `
      <tr>
        <td data-label="Ngày phục vụ"><strong style="font-family:var(--font-mono); color:var(--green-800);">${formatDateVN(order.serviceDate)}</strong></td>
        <td data-label="Mã đơn"><div><strong>${order.id}</strong><br/><span style="font-size:0.72rem; color:var(--text-muted);">Đặt ${order.orderTime}</span></div></td>
        <td data-label="Khách hàng"><div><strong>${order.customerName}</strong><br/><span style="font-size:0.74rem; color:var(--text-secondary);">📞 ${order.customerPhone}</span></div></td>
        <td data-label="Ca nhận"><span class="badge badge-green">${shift.shortName}</span></td>
        <td data-label="Địa điểm giao"><strong>${hub.name}</strong></td>
        <td data-label="Chi tiết món"><div>${itemsDesc}</div></td>
        <td data-label="Doanh thu"><strong style="color:var(--orange-600); font-family:var(--font-mono);">${formatVND(total)}</strong></td>
      </tr>
    `;
  }).join('');
}

function exportArchiveCSV() {
  const rows = getFilteredArchivedOrders();
  if (rows.length === 0) return showToast('Chưa có dữ liệu lịch sử để xuất file!');

  const headers = ['Ngay_Phuc_Vu', 'Ma_Don', 'Gio_Dat', 'Khach_Hang', 'So_Dien_Thoai', 'Ca_Nhan', 'Dia_Diem_Giao', 'Chi_Tiet_Mon', 'So_Suat', 'Tong_Tien_VND', 'Thanh_Toan'];
  const csvLines = [headers.join(',')];

  rows.forEach(o => {
    const shift = getShiftById(o.shiftId);
    const hub = getHubById(o.hubId);
    const itemsText = o.items.map(i => `${getDishById(i.dishId)?.name || i.dishId} x${i.quantity}`).join('; ');
    const portions = o.items.reduce((s, i) => s + i.quantity, 0);
    const total = o.items.reduce((s, i) => s + i.price * i.quantity, 0);

    csvLines.push([
      formatDateVN(o.serviceDate),
      o.id,
      o.orderTime,
      `"${(o.customerName || '').replace(/"/g, '""')}"`,
      `"${o.customerPhone || ''}"`,
      `"${shift.shortName}"`,
      `"${(hub.name || '').replace(/"/g, '""')}"`,
      `"${itemsText.replace(/"/g, '""')}"`,
      portions,
      total,
      `"${o.paymentMethod || ''}"`
    ].join(','));
  });

  const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Kho_Lich_Su_Bep_Xanh_${getNowVN().isoDate}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast(`Đã xuất file Excel (CSV) gồm ${rows.length} đơn lịch sử!`);
}

function resetDemoData() {
  localStorage.removeItem(STORAGE_KEY);
  state = buildInitialState();
  cart = [{ dishId: 'DISH_01', quantity: 1 }];
  resetDishForm();
  resetShiftForm();
  resetHubForm();
  renderCustomerView();
  renderAdminDashboard();
  showToast('Đã khôi phục dữ liệu mẫu theo ngày hôm nay (GMT+7)!');
}

/* ==========================================================================
   KHỞI ĐỘNG HỆ THỐNG & BỘ ĐẾM THỜI GIAN THỰC 1 GIÂY/LẦN
   ========================================================================== */
window.addEventListener('DOMContentLoaded', () => {
  ensureValidSelections();
  updateCloudBadgeUI();
  resetDishForm();
  resetShiftForm();
  resetHubForm();
  renderCustomerView();
  renderAdminDashboard();
  renderNewOrderNotifications();
  tickRealTimeClock();
  setInterval(tickRealTimeClock, 1000);

  if (state.cloudApiUrl) {
    syncFromCloudNow(true, false);
  }

  // Chỉ tự động kiểm tra đơn hàng mới mỗi 5 giây khi đang mở giao diện Quản lý Bếp
  // (Khách hàng chỉ tải 1 lần lúc mở web -> tăng sức chịu tải lên 300–500+ khách xem cùng lúc)
  setInterval(() => {
    if (state.cloudApiUrl && !document.hidden && isAdminViewActive()) {
      syncFromCloudNow(true, true);
    }
  }, 5000);

  // Đồng bộ ngay lập tức khi Quản lý quay lại tab trình duyệt
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.cloudApiUrl && isAdminViewActive()) {
      syncFromCloudNow(true, true);
    }
  });

  // Đồng bộ tức thì nếu mở 2 tab trên cùng 1 máy (1 tab đặt hàng, 1 tab quản lý)
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY && e.newValue) {
      try {
        const updated = JSON.parse(e.newValue);
        if (Array.isArray(updated.orders)) {
          const incoming = normalizeOrders(updated.orders);
          const arrived = incoming.filter(o => !knownOrderIds.has(o.id));
          state.orders = incoming;
          knownOrderIds = new Set(state.orders.map(o => o.id));
          renderAdminKPIs();
          renderDailyProductionPlan();
          renderAdminOrdersTab();
          renderAdminArchiveTab();
          if (arrived.length > 0) {
            arrived.forEach(o => newlyArrivedOrderIds.add(o.id));
            unreadNewOrders = [...arrived, ...unreadNewOrders];
            renderNewOrderNotifications();
            playNewOrderChime();
            showToast(`🔔 ĐƠN HÀNG MỚI #${arrived[0].id} từ ${arrived[0].customerName} vừa gửi về!`);
          }
        }
      } catch (err) {
        // ignore parse error
      }
    }
  });
});
