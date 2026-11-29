/* ==========================================================================
   BẾP XANH - PRODUCTION & DISPATCH OPERATIONS ENGINE (app.js)
   Bao gồm trọn vẹn các nghiệp vụ cốt lõi:
   1. Tách biệt Dữ liệu Vận hành Trong Ngày (serviceDate) & Tự động Reset Ngày Mới
   2. Đặt trước thông minh cho Hôm nay hoặc Ngày mai (Customer View)
   3. Quy đổi ngược Giờ Hẹn Nhận -> Giờ Đóng Thùng -> Giờ Xuất Xe theo Phút Đi Đường
   4. Biểu đồ Dòng đơn đổ về & Kiểm đếm 2 lớp Chống Sót Đơn (Đóng thùng -> Xuất xe -> Giao khách)
   5. Dự báo Vật tư Auto-MRP & Lịch nấu Just-in-Time khớp chuyến xe sớm nhất
   6. Thiết lập linh động Thực đơn, Ảnh, BOM, Ca nhận & Địa điểm giao
   7. Kho Dữ Liệu Lịch Sử (Data Warehouse) lọc theo ngày & Xuất báo cáo Excel (CSV)
   ========================================================================== */

const STORAGE_KEY = 'bep_xanh_app_state_v3';
const LOADING_BUFFER_MINS = 5; // 5 phút bốc xếp thùng giữ nhiệt lên xe

// Tiện ích xử lý Ngày (YYYY-MM-DD) theo giờ địa phương
function pad2(num) {
  return String(num).padStart(2, '0');
}

function getRealTodayISO() {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function addDaysISO(isoDateStr, deltaDays) {
  const parts = (isoDateStr || getRealTodayISO()).split('-').map(Number);
  const dt = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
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

// Thư viện ảnh món ăn mẫu
const PRESET_IMAGES = [
  {
    id: 'preset-ga-nuong',
    label: 'Cơm Gà Nướng Sả',
    url: 'https://images.unsplash.com/photo-1598515214211-89d3c73ae83b?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'preset-bo-tieu',
    label: 'Cơm Bò Sốt Tiêu Đen',
    url: 'https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'preset-ca-hoi',
    label: 'Cá Hồi Áp Chảo',
    url: 'https://images.unsplash.com/photo-1467003909585-2f8a72700288?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'preset-suon-nuong',
    label: 'Sườn Non Nướng BBQ',
    url: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'preset-uc-ga',
    label: 'Bowl Ức Gà Eat Clean',
    url: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=800&q=80'
  },
  {
    id: 'preset-com-tam',
    label: 'Suất Ăn Đầy Đặn',
    url: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80'
  }
];

// Ca nhận hàng mặc định
const DEFAULT_SHIFTS = [
  {
    id: 'LUNCH_1130',
    name: 'Ca Trưa (Giao 11:30 - 12:00)',
    shortName: 'Ca Trưa 11:30',
    deliveryHour: 11,
    deliveryMinute: 30,
    cutoffHour: 9,
    cutoffMinute: 0,
    active: true
  },
  {
    id: 'DINNER_1800',
    name: 'Ca Tối (Giao 18:00 - 18:30)',
    shortName: 'Ca Tối 18:00',
    deliveryHour: 18,
    deliveryMinute: 0,
    cutoffHour: 15,
    cutoffMinute: 30,
    active: true
  }
];

// Địa điểm nhận hàng mặc định kèm Thời gian di chuyển từ bếp (travelMinutes)
const DEFAULT_HUBS = [
  {
    id: 'HUB_BK_TDN',
    name: 'Cổng Trần Đại Nghĩa - ĐH Bách Khoa HN',
    university: 'ĐH Bách Khoa Hà Nội',
    spotNote: 'Bốt bảo vệ cổng Trần Đại Nghĩa (cạnh cây ATM)',
    shipperName: 'Nguyễn Văn Hùng (Xe giữ nhiệt #01)',
    travelMinutes: 8,
    active: true
  },
  {
    id: 'HUB_BK_GP',
    name: 'Cổng Parabol Giải Phóng - ĐH Bách Khoa HN',
    university: 'ĐH Bách Khoa Hà Nội',
    spotNote: 'Sảnh bên phải cổng Parabol Giải Phóng',
    shipperName: 'Trần Quốc Tuấn (Xe giữ nhiệt #02)',
    travelMinutes: 10,
    active: true
  },
  {
    id: 'HUB_XD_KTX',
    name: 'Ký túc xá ĐH Xây Dựng (Phố Trần Đại Nghĩa)',
    university: 'ĐH Xây Dựng Hà Nội',
    spotNote: 'Cổng chính KTX Xây Dựng',
    shipperName: 'Phạm Hoàng Nam (Xe giữ nhiệt #04)',
    travelMinutes: 9,
    active: true
  },
  {
    id: 'HUB_KTQD_A1',
    name: 'Sảnh Tòa A1 - ĐH Kinh Tế Quốc Dân (NEU)',
    university: 'ĐH Kinh Tế Quốc Dân',
    spotNote: 'Bàn nhận đồ Bếp Xanh đối diện sảnh A1',
    shipperName: 'Lê Minh Đức (Xe giữ nhiệt #03)',
    travelMinutes: 12,
    active: true
  },
  {
    id: 'HUB_QG_XT',
    name: 'Cổng chính ĐH Quốc Gia HN (144 Xuân Thủy)',
    university: 'ĐH Quốc Gia Hà Nội',
    spotNote: 'Khu vực nhà chờ xe buýt cổng Xuân Thủy',
    shipperName: 'Vũ Đình Khoa (Xe giữ nhiệt #05)',
    travelMinutes: 32,
    active: true
  }
];

const DEFAULT_CLOUD_API_URL = 'https://script.google.com/macros/s/AKfycbwxg6_oRfOWpwWWStPFOfTZaWrn-dGOdJiFiFyRrF77yUytfd3ONIc6t8IfUSWILAuC-w/exec';

function buildInitialState() {
  const todayISO = getRealTodayISO();
  const yesterdayISO = addDaysISO(todayISO, -1);
  const twoDaysAgoISO = addDaysISO(todayISO, -2);

  return {
    cloudApiUrl: DEFAULT_CLOUD_API_URL,
    lastSystemRealDate: todayISO,
    simulatedDate: todayISO,
    simulatedTime: '08:15',
    customerDateMode: 'TODAY', // 'TODAY' hoặc 'TOMORROW'
    selectedShiftId: 'LUNCH_1130',
    selectedHubId: 'HUB_BK_TDN',
    selectedCategory: 'ALL',
    adminActiveTab: 'TAB_ORDERS',
    adminFilterShiftId: 'LUNCH_1130',
    adminOrdersFilter: 'ALL',
    editingDishId: null,
    editingShiftId: null,
    editingHubId: null,
    bomSelectedDishId: 'DISH_01',
    shifts: JSON.parse(JSON.stringify(DEFAULT_SHIFTS)),
    hubs: JSON.parse(JSON.stringify(DEFAULT_HUBS)),
    dishes: [
      {
        id: 'DISH_01',
        name: 'Cơm Đùi Gà Nướng Sả Mật Ong',
        category: 'Cơm Đầy Đặn',
        price: 42000,
        calories: '620 kcal',
        prepMinutesPerPortion: 2.5,
        available: true,
        description: 'Đùi gà góc tư ướp sả tươi & mật ong rừng nướng vàng da, ăn kèm cơm gạo tám ST25, bông cải xanh luộc và canh rong biển.',
        image: 'https://images.unsplash.com/photo-1598515214211-89d3c73ae83b?auto=format&fit=crop&w=800&q=80',
        bom: [
          { id: 'b1', name: 'Thịt đùi gà tươi', amount: 180, unit: 'gram' },
          { id: 'b2', name: 'Gạo tám thơm ST25', amount: 130, unit: 'gram' },
          { id: 'b3', name: 'Bông cải xanh & cà rốt', amount: 90, unit: 'gram' },
          { id: 'b4', name: 'Sốt ướp sả mật ong', amount: 25, unit: 'ml' }
        ]
      },
      {
        id: 'DISH_02',
        name: 'Cơm Bò Lúc Lắc Sốt Tiêu Đen',
        category: 'Cơm Đầy Đặn',
        price: 48000,
        calories: '650 kcal',
        prepMinutesPerPortion: 3.0,
        available: true,
        description: 'Thăn bò Úc thái vuông áp chảo lửa lớn cùng ớt chuông Đà Lạt, hành tây và sốt tiêu đen Phú Quốc đậm vị.',
        image: 'https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=800&q=80',
        bom: [
          { id: 'b5', name: 'Thăn bò Úc tươi', amount: 150, unit: 'gram' },
          { id: 'b6', name: 'Gạo tám thơm ST25', amount: 130, unit: 'gram' },
          { id: 'b7', name: 'Ớt chuông & hành tây', amount: 85, unit: 'gram' },
          { id: 'b8', name: 'Sốt tiêu đen đặc biệt', amount: 30, unit: 'ml' }
        ]
      },
      {
        id: 'DISH_03',
        name: 'Cơm Cá Hồi Áp Chảo Sốt Chanh Leo',
        category: 'Healthy & Eat Clean',
        price: 55000,
        calories: '540 kcal',
        prepMinutesPerPortion: 3.5,
        available: true,
        description: 'Cá hồi Nauy phi lê áp chảo giòn da, rưới sốt chanh leo thanh mát, dùng kèm cơm gạo lứt tím than và đậu cô ve.',
        image: 'https://images.unsplash.com/photo-1467003909585-2f8a72700288?auto=format&fit=crop&w=800&q=80',
        bom: [
          { id: 'b9', name: 'Cá hồi Nauy phi lê', amount: 140, unit: 'gram' },
          { id: 'b10', name: 'Gạo lứt tím than', amount: 120, unit: 'gram' },
          { id: 'b11', name: 'Bông cải xanh & cà rốt', amount: 100, unit: 'gram' },
          { id: 'b12', name: 'Sốt chanh leo tươi', amount: 25, unit: 'ml' }
        ]
      },
      {
        id: 'DISH_04',
        name: 'Cơm Sườn Non Nướng BBQ Hàn Quốc',
        category: 'Cơm Đầy Đặn',
        price: 45000,
        calories: '680 kcal',
        prepMinutesPerPortion: 2.8,
        available: true,
        description: 'Sườn non heo chọn lọc nướng sốt BBQ Hàn Quốc mềm mọng, kèm kim chi cải thảo nhà làm và trứng ốp la.',
        image: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=800&q=80',
        bom: [
          { id: 'b13', name: 'Sườn non heo tươi', amount: 170, unit: 'gram' },
          { id: 'b14', name: 'Gạo tám thơm ST25', amount: 130, unit: 'gram' },
          { id: 'b15', name: 'Trứng gà ta', amount: 1, unit: 'quả' },
          { id: 'b16', name: 'Kim chi & rau củ luộc', amount: 80, unit: 'gram' }
        ]
      },
      {
        id: 'DISH_05',
        name: 'Bowl Ức Gà Áp Chảo & Gạo Lứt',
        category: 'Healthy & Eat Clean',
        price: 40000,
        calories: '460 kcal',
        prepMinutesPerPortion: 2.0,
        available: true,
        description: 'Suất ăn giàu đạm ít béo cho sinh viên & giảng viên giữ dáng: ức gà thảo mộc mềm ngọt, ngô ngọt, trứng luộc lòng đào.',
        image: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=800&q=80',
        bom: [
          { id: 'b17', name: 'Ức gà phi lê tươi', amount: 160, unit: 'gram' },
          { id: 'b18', name: 'Gạo lứt tím than', amount: 110, unit: 'gram' },
          { id: 'b19', name: 'Trứng gà ta', amount: 1, unit: 'quả' },
          { id: 'b20', name: 'Xà lách & ngô ngọt', amount: 100, unit: 'gram' }
        ]
      }
    ],
    orders: [
      // === ĐƠN TRONG NGÀY HÔM NAY (ACTIVE OPERATIONS) ===
      {
        id: 'BX-1031',
        serviceDate: todayISO,
        orderTime: '07:20',
        customerName: 'Vũ Ngọc Ánh (SV ĐH Quốc Gia)',
        customerPhone: '0904556677',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_QG_XT',
        paymentMethod: 'Chuyển khoản QR',
        fulfillmentStatus: 'PACKED',
        items: [
          { dishId: 'DISH_03', quantity: 2, price: 55000 },
          { dishId: 'DISH_05', quantity: 2, price: 40000 }
        ]
      },
      {
        id: 'BX-1032',
        serviceDate: todayISO,
        orderTime: '07:38',
        customerName: 'Lê Hải Đăng (SV CNTT ĐHQG)',
        customerPhone: '0989223344',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_QG_XT',
        paymentMethod: 'Chuyển khoản QR',
        fulfillmentStatus: 'NEW',
        items: [
          { dishId: 'DISH_01', quantity: 3, price: 42000 }
        ]
      },
      {
        id: 'BX-1033',
        serviceDate: todayISO,
        orderTime: '07:45',
        customerName: 'Nguyễn Minh Hoàng (SV K67 CNTT)',
        customerPhone: '0984123456',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_BK_TDN',
        paymentMethod: 'Chuyển khoản QR',
        fulfillmentStatus: 'PACKED',
        items: [
          { dishId: 'DISH_01', quantity: 2, price: 42000 },
          { dishId: 'DISH_05', quantity: 1, price: 40000 }
        ]
      },
      {
        id: 'BX-1034',
        serviceDate: todayISO,
        orderTime: '08:02',
        customerName: 'ThS. Lê Thu Trang (Giảng viên Viện KT)',
        customerPhone: '0912345678',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_BK_TDN',
        paymentMethod: 'Chuyển khoản QR',
        fulfillmentStatus: 'NEW',
        items: [
          { dishId: 'DISH_03', quantity: 2, price: 55000 },
          { dishId: 'DISH_02', quantity: 1, price: 48000 }
        ]
      },
      {
        id: 'BX-1035',
        serviceDate: todayISO,
        orderTime: '08:08',
        customerName: 'Phạm Hương Giang (CLB Sinh Viên NEU)',
        customerPhone: '0933445566',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_KTQD_A1',
        paymentMethod: 'Chuyển khoản QR',
        fulfillmentStatus: 'NEW',
        items: [
          { dishId: 'DISH_01', quantity: 4, price: 42000 },
          { dishId: 'DISH_02', quantity: 2, price: 48000 }
        ]
      },
      {
        id: 'BX-1036',
        serviceDate: todayISO,
        orderTime: '08:12',
        customerName: 'Trần Quốc Bảo (SV K68 Cơ Khí)',
        customerPhone: '0977889900',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_BK_GP',
        paymentMethod: 'Tiền mặt khi nhận',
        fulfillmentStatus: 'NEW',
        items: [
          { dishId: 'DISH_04', quantity: 3, price: 45000 }
        ]
      },
      {
        id: 'BX-1037',
        serviceDate: todayISO,
        orderTime: '08:14',
        customerName: 'Đỗ Tuấn Kiệt (KTX Xây Dựng)',
        customerPhone: '0966112233',
        shiftId: 'DINNER_1800',
        hubId: 'HUB_XD_KTX',
        paymentMethod: 'Tiền mặt khi nhận',
        fulfillmentStatus: 'NEW',
        items: [
          { dishId: 'DISH_01', quantity: 2, price: 42000 },
          { dishId: 'DISH_04', quantity: 2, price: 45000 }
        ]
      },

      // === DỮ LIỆU ĐƠN CŨ TRONG KHO LỊCH SỬ (HÔM QUA & HÔM KIA) ===
      {
        id: 'BX-0988',
        serviceDate: yesterdayISO,
        orderTime: '08:10',
        customerName: 'Ngô Thanh Tùng (SV Bách Khoa)',
        customerPhone: '0983112299',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_BK_TDN',
        paymentMethod: 'Chuyển khoản QR',
        fulfillmentStatus: 'DELIVERED',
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
        fulfillmentStatus: 'DELIVERED',
        items: [
          { dishId: 'DISH_03', quantity: 4, price: 55000 }
        ]
      },
      {
        id: 'BX-0992',
        serviceDate: yesterdayISO,
        orderTime: '14:20',
        customerName: 'Bùi Phương Thảo (KTX Xây Dựng)',
        customerPhone: '0972445511',
        shiftId: 'DINNER_1800',
        hubId: 'HUB_XD_KTX',
        paymentMethod: 'Tiền mặt khi nhận',
        fulfillmentStatus: 'DELIVERED',
        items: [
          { dishId: 'DISH_04', quantity: 3, price: 45000 },
          { dishId: 'DISH_05', quantity: 2, price: 40000 }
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
        fulfillmentStatus: 'DELIVERED',
        items: [
          { dishId: 'DISH_01', quantity: 10, price: 42000 },
          { dishId: 'DISH_04', quantity: 5, price: 45000 }
        ]
      },
      {
        id: 'BX-0945',
        serviceDate: twoDaysAgoISO,
        orderTime: '08:25',
        customerName: 'Đặng Quốc Khánh (SV K66 Bách Khoa)',
        customerPhone: '0936778899',
        shiftId: 'LUNCH_1130',
        hubId: 'HUB_BK_GP',
        paymentMethod: 'Chuyển khoản QR',
        fulfillmentStatus: 'DELIVERED',
        items: [
          { dishId: 'DISH_02', quantity: 4, price: 48000 }
        ]
      }
    ]
  };
}

let hubSearchQueries = {}; // Lưu từ khóa tìm nhanh SĐT/Tên khách tại từng điểm giao
let state = loadState();
let cart = [
  { dishId: 'DISH_01', quantity: 1 }
];

function normalizeOrders(ordersList, fallbackDate) {
  return (ordersList || []).map(o => {
    let orderTime = o.orderTime;
    if (!orderTime && o.createdAt) {
      const m = String(o.createdAt).match(/(\d{1,2}:\d{2})/);
      orderTime = m ? m[1] : '08:00';
    }
    return {
      ...o,
      serviceDate: o.serviceDate || fallbackDate,
      orderTime: orderTime || '08:00',
      fulfillmentStatus: o.fulfillmentStatus || 'NEW'
    };
  });
}

function loadState() {
  const defaults = buildInitialState();
  const realToday = getRealTodayISO();
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('bep_xanh_app_state_v2');
    if (raw) {
      const parsed = JSON.parse(raw);
      const merged = {
        ...defaults,
        ...parsed,
        shifts: Array.isArray(parsed.shifts) && parsed.shifts.length > 0
          ? parsed.shifts
          : defaults.shifts,
        hubs: Array.isArray(parsed.hubs) && parsed.hubs.length > 0
          ? parsed.hubs.map(h => ({ travelMinutes: 12, ...h }))
          : defaults.hubs,
        orders: Array.isArray(parsed.orders)
          ? normalizeOrders(parsed.orders, parsed.simulatedDate || realToday)
          : defaults.orders,
        cloudApiUrl: parsed.cloudApiUrl || DEFAULT_CLOUD_API_URL
      };

      // TỰ ĐỘNG SANG NGÀY MỚI KHI ĐỒNG HỒ LỊCH THỰC TẾ QUA 00:00
      if (merged.lastSystemRealDate && realToday > merged.lastSystemRealDate) {
        merged.simulatedDate = realToday;
        merged.lastSystemRealDate = realToday;
      } else if (!merged.simulatedDate) {
        merged.simulatedDate = realToday;
        merged.lastSystemRealDate = realToday;
      }
      return merged;
    }
  } catch (e) {
    console.warn('Không thể đọc localStorage, khởi tạo mặc định:', e);
  }
  return defaults;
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

async function pushStateToCloud() {
  if (!state.cloudApiUrl) return;
  try {
    await fetch(state.cloudApiUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        data: {
          dishes: state.dishes,
          orders: state.orders,
          shifts: state.shifts,
          hubs: state.hubs
        }
      })
    });
  } catch (err) {
    console.warn('Không thể đẩy dữ liệu lên Cloud API:', err);
  }
}

async function syncFromCloudNow(silent = false) {
  if (!state.cloudApiUrl) {
    if (!silent) showToast('Vui lòng dán link Google Sheets Web App URL vào ô Kết nối Cloud!');
    return;
  }
  try {
    const res = await fetch(state.cloudApiUrl);
    const json = await res.json();
    if (json && json.status === 'OK' && json.data) {
      if (Array.isArray(json.data.dishes) && json.data.dishes.length > 0) state.dishes = json.data.dishes;
      if (Array.isArray(json.data.orders)) {
        state.orders = normalizeOrders(json.data.orders, state.simulatedDate);
      }
      if (Array.isArray(json.data.shifts) && json.data.shifts.length > 0) state.shifts = json.data.shifts;
      if (Array.isArray(json.data.hubs) && json.data.hubs.length > 0) {
        state.hubs = json.data.hubs.map(h => ({ travelMinutes: 12, ...h }));
      }
      ensureValidSelections();
      saveState(true);
      renderCustomerView();
      renderAdminDashboard();
      if (!silent) showToast('Đã đồng bộ dữ liệu mới nhất từ Google Sheets Cloud!');
    } else if (json && json.status === 'EMPTY') {
      await pushStateToCloud();
      if (!silent) showToast('Đã khởi tạo dữ liệu mẫu lên Google Sheets thành công!');
    }
  } catch (err) {
    if (!silent) showToast('Không thể kết nối Cloud URL. Hãy kiểm tra quyền truy cập "Anyone" trên Apps Script.');
  }
}

function saveCloudApiUrl() {
  const input = document.getElementById('cloud-api-url-input');
  if (!input) return;
  const url = input.value.trim();
  state.cloudApiUrl = url;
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
   TIỆN ÍCH THỜI GIAN, TRA CỨU DỮ LIỆU & TÍNH NGƯỢC GIỜ XUẤT HÀNG
   ========================================================================== */
function formatVND(amount) {
  return Number(amount || 0).toLocaleString('vi-VN') + 'đ';
}

function timeToMinutes(timeStr) {
  if (!timeStr || !timeStr.includes(':')) return 495;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTimeStr(totalMinutes) {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${pad2(h)}:${pad2(m)}`;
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
    || state.shifts[0]
    || { id: shiftId, name: shiftId, shortName: shiftId, deliveryHour: 11, deliveryMinute: 30, cutoffHour: 9, cutoffMinute: 0 };
}

function getHubById(hubId) {
  return (state.hubs || []).find(h => h.id === hubId)
    || DEFAULT_HUBS.find(h => h.id === hubId)
    || state.hubs[0]
    || { id: hubId, name: hubId, university: 'Điểm nhận', spotNote: '', shipperName: '', travelMinutes: 12 };
}

function getDishById(dishId) {
  return state.dishes.find(d => d.id === dishId);
}

// Tách bạch Đơn Trong Ngày Đang Vận Hành vs Kho Dữ Liệu Lịch Sử
function getWorkingDayOrders() {
  return state.orders.filter(o => o.serviceDate === state.simulatedDate);
}

function getArchivedOrders() {
  return state.orders.filter(o => o.serviceDate < state.simulatedDate);
}

// Quy đổi ngược từ Giờ hẹn khách nhận -> Giờ xe rời bếp -> Giờ bắt đầu đóng thùng
function calcHubDispatchTimeline(shift, hub, portionCount = 0) {
  const deliveryMins = shift.deliveryHour * 60 + shift.deliveryMinute;
  const travelMins = Math.max(1, Number(hub.travelMinutes) || 12);
  const dispatchMins = deliveryMins - travelMins - LOADING_BUFFER_MINS;
  const packDuration = Math.max(8, Math.ceil(Math.max(1, portionCount) * 0.6));
  const packStartMins = dispatchMins - packDuration;

  return {
    deliveryMins,
    travelMins,
    dispatchMins,
    packStartMins,
    deliveryStr: minutesToTimeStr(deliveryMins),
    dispatchStr: minutesToTimeStr(dispatchMins),
    packStartStr: minutesToTimeStr(packStartMins)
  };
}

function getFulfillmentBadgeHtml(status) {
  switch (status) {
    case 'PACKED':
      return `<span class="badge badge-warning">📦 Đã đóng thùng</span>`;
    case 'SHIPPING':
      return `<span class="badge badge-info">🛵 Đang trên xe giao</span>`;
    case 'DELIVERED':
      return `<span class="badge badge-green">✅ Khách đã nhận</span>`;
    default:
      return `<span class="badge badge-orange">⏳ Chờ đóng gói</span>`;
  }
}

function ensureValidSelections() {
  const activeShifts = getActiveShifts();
  if (!activeShifts.some(s => s.id === state.selectedShiftId) && activeShifts.length > 0) {
    state.selectedShiftId = activeShifts[0].id;
  }
  if (!state.shifts.some(s => s.id === state.adminFilterShiftId) && state.shifts.length > 0) {
    state.adminFilterShiftId = state.shifts[0].id;
  }

  const activeHubs = getActiveHubs();
  if (!activeHubs.some(h => h.id === state.selectedHubId) && activeHubs.length > 0) {
    state.selectedHubId = activeHubs[0].id;
  }
}

function getCustomerTargetDateISO() {
  return state.customerDateMode === 'TOMORROW'
    ? addDaysISO(state.simulatedDate, 1)
    : state.simulatedDate;
}

function checkShiftPreorderStatus(shiftId, dateMode = state.customerDateMode) {
  const shift = getShiftById(shiftId);
  const cutoffStr = `${pad2(shift.cutoffHour)}:${pad2(shift.cutoffMinute)}`;
  const deliveryStr = `${pad2(shift.deliveryHour)}:${pad2(shift.deliveryMinute)}`;

  if (dateMode === 'TOMORROW') {
    const tomorrowVN = formatShortDateVN(addDaysISO(state.simulatedDate, 1));
    return {
      isOpen: true,
      badgeText: `🟢 Mở đặt sớm (${tomorrowVN})`,
      detailText: `Đặt trước cho ngày mai (${tomorrowVN}) • Giao tới điểm nhận lúc ${deliveryStr}`
    };
  }

  const currentMins = timeToMinutes(state.simulatedTime);
  const cutoffMins = shift.cutoffHour * 60 + shift.cutoffMinute;
  const remainingMins = cutoffMins - currentMins;

  if (remainingMins > 0) {
    const hrs = Math.floor(remainingMins / 60);
    const mins = remainingMins % 60;
    return {
      isOpen: true,
      badgeText: `🟢 Còn ${hrs > 0 ? hrs + 'h' : ''}${mins}p`,
      detailText: `Chốt sổ ${cutoffStr} hôm nay • Giao tới điểm nhận lúc ${deliveryStr}`
    };
  } else {
    return {
      isOpen: false,
      badgeText: `🔒 Đã khóa lúc ${cutoffStr}`,
      detailText: `Ca hôm nay đã chốt sổ (${cutoffStr}). Bạn có thể chọn Ca khác hoặc đổi sang "Ngày mai"!`
    };
  }
}

function showToast(message) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast-msg';
  el.innerHTML = `<span>✅</span> <span>${message}</span>`;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3400);
}

/* ==========================================================================
   CHUYỂN NGÀY MỚI / CHỐT SỔ CUỐI NGÀY (DAILY RESET & ARCHIVE ROLLOVER)
   ========================================================================== */
function syncNavbarDateTimeInputs() {
  const dateInput = document.getElementById('sim-date-select');
  const clockInput = document.getElementById('sim-clock-select');
  const adminDatePill = document.getElementById('admin-working-date-pill');

  if (dateInput) dateInput.value = state.simulatedDate;
  if (clockInput) clockInput.value = state.simulatedTime;
  if (adminDatePill) {
    adminDatePill.textContent = `📅 Ngày vận hành: ${formatDateVN(state.simulatedDate)}`;
  }
}

function handleSimulatedDateChange(newDateISO) {
  if (!newDateISO) return;
  state.simulatedDate = newDateISO;
  saveState(true);
  syncNavbarDateTimeInputs();
  renderCustomerView();
  renderAdminDashboard();
  showToast(`Đã chuyển ngày làm việc sang ${formatDateVN(newDateISO)}. Dữ liệu ngày cũ nằm trong Kho Lịch Sử!`);
}

function handleSimulatedTimeChange(newTime) {
  if (!newTime) return;
  state.simulatedTime = newTime;
  saveState(true);
  renderCustomerView();
  renderAdminDashboard();
  showToast(`Đã đổi giờ hệ thống sang ${newTime}`);
}

function advanceToNextDay() {
  const prevDate = state.simulatedDate;
  const nextDate = addDaysISO(prevDate, 1);
  state.simulatedDate = nextDate;
  state.simulatedTime = '07:30';
  state.customerDateMode = 'TODAY';
  saveState();
  syncNavbarDateTimeInputs();
  renderCustomerView();
  renderAdminDashboard();
  showToast(`Đã sang ngày mới ${formatDateVN(nextDate)}! Đơn ngày ${formatShortDateVN(prevDate)} đã lưu vào Kho Lịch Sử, bảng hôm nay reset về 0.`);
}

function closeDayAndRollover() {
  const todayOrders = getWorkingDayOrders();
  // Đánh dấu hoàn tất cho các đơn của ngày đang chốt trước khi sang ngày mới
  todayOrders.forEach(o => {
    o.fulfillmentStatus = 'DELIVERED';
  });
  const closedCount = todayOrders.length;
  const prevDateVN = formatDateVN(state.simulatedDate);
  const nextDate = addDaysISO(state.simulatedDate, 1);

  state.simulatedDate = nextDate;
  state.simulatedTime = '07:30';
  state.customerDateMode = 'TODAY';
  saveState();
  syncNavbarDateTimeInputs();
  renderCustomerView();
  renderAdminDashboard();
  showToast(`Đã chốt sổ ${closedCount} đơn ngày ${prevDateVN} đưa vào Kho Lịch Sử & mở ngày mới ${formatDateVN(nextDate)}!`);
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
   RENDER CUSTOMER VIEW (GIAO DIỆN ĐẶT MÓN GỌN ĐẸP)
   ========================================================================== */
function renderCustomerView() {
  ensureValidSelections();
  syncNavbarDateTimeInputs();

  // Nếu đang ở chế độ Hôm nay mà TẤT CẢ các ca hôm nay đều đã khóa, gợi ý/tự mở sang Ngày mai nếu chưa có lựa chọn mở
  const activeShifts = getActiveShifts();
  if (state.customerDateMode === 'TODAY') {
    const openToday = activeShifts.find(s => checkShiftPreorderStatus(s.id, 'TODAY').isOpen);
    if (!openToday) {
      // Tất cả các ca hôm nay đã khóa -> Tự chuyển sang đặt trước Ngày mai để không mất đơn của khách
      state.customerDateMode = 'TOMORROW';
    } else if (!checkShiftPreorderStatus(state.selectedShiftId, 'TODAY').isOpen) {
      state.selectedShiftId = openToday.id;
    }
  }

  renderCategoryTabs();
  renderMenuGrid();
  renderOrderPickupControls();
  renderCartSidebar();
}

function handleCustomerDateModeChange(mode) {
  state.customerDateMode = mode;
  saveState(true);
  renderOrderPickupControls();
  renderMenuGrid();
  renderCartSidebar();
}

function renderOrderPickupControls() {
  const dateModeSelect = document.getElementById('customer-date-mode-select');
  const shiftSelect = document.getElementById('customer-shift-select');
  const hubSelect = document.getElementById('customer-hub-select');
  const badgeEl = document.getElementById('cutoff-status-badge');
  const detailEl = document.getElementById('cutoff-detail-note');
  const hubNoteEl = document.getElementById('selected-hub-spot-note');

  const todayShort = formatShortDateVN(state.simulatedDate);
  const tomorrowShort = formatShortDateVN(addDaysISO(state.simulatedDate, 1));
  const activeShifts = getActiveShifts();
  const activeHubs = getActiveHubs();
  const anyOpenToday = activeShifts.some(s => checkShiftPreorderStatus(s.id, 'TODAY').isOpen);

  if (dateModeSelect) {
    dateModeSelect.innerHTML = `
      <option value="TODAY" ${state.customerDateMode === 'TODAY' ? 'selected' : ''}>
        Hôm nay (${todayShort}) ${!anyOpenToday ? '— Đã hết giờ nhận' : ''}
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

  const status = checkShiftPreorderStatus(state.selectedShiftId, state.customerDateMode);
  if (badgeEl) {
    badgeEl.className = status.isOpen ? 'badge badge-green' : 'badge badge-danger';
    badgeEl.textContent = status.badgeText;
  }
  if (detailEl) {
    detailEl.textContent = status.detailText;
  }

  const hub = getHubById(state.selectedHubId);
  if (hubNoteEl) {
    hubNoteEl.textContent = hub.spotNote ? `📍 Nhận tại: ${hub.spotNote}` : '';
  }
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

  const shiftStatus = checkShiftPreorderStatus(state.selectedShiftId, state.customerDateMode);

  grid.innerHTML = filtered.map(dish => {
    const canOrder = dish.available && shiftStatus.isOpen;
    return `
      <article class="dish-card ${!dish.available ? 'sold-out' : ''}">
        <div class="dish-img-wrap">
          <img src="${dish.image}" alt="${dish.name}" class="dish-img" onerror="this.src='https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80'" />
          <div class="dish-badges-top">
            <span class="dish-pill-glass">${dish.category}</span>
            <span class="dish-cal-pill">
              ${dish.available ? (dish.calories || '580 kcal') : 'Tạm hết'}
            </span>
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

  const shiftStatus = checkShiftPreorderStatus(state.selectedShiftId, state.customerDateMode);
  if (!shiftStatus.isOpen) {
    showToast('Ca nhận này đã khóa sổ! Hãy chọn Ngày mai hoặc ca khác trong Đơn của bạn.');
    return;
  }

  const existing = cart.find(item => item.dishId === dishId);
  if (existing) {
    existing.quantity += 1;
  } else {
    cart.push({ dishId, quantity: 1 });
  }
  renderCartSidebar();
  showToast(`Đã thêm "${dish.name}"`);
}

function updateCartQty(dishId, delta) {
  const idx = cart.findIndex(i => i.dishId === dishId);
  if (idx === -1) return;
  cart[idx].quantity += delta;
  if (cart[idx].quantity <= 0) {
    cart.splice(idx, 1);
  }
  renderCartSidebar();
}

function renderCartSidebar() {
  const listEl = document.getElementById('cart-items-container');
  const countBadge = document.getElementById('nav-cart-count');
  const totalPortionsEl = document.getElementById('cart-total-portions');
  const totalPriceEl = document.getElementById('cart-total-price');
  const submitBtn = document.getElementById('btn-submit-preorder');

  cart = cart.filter(item => Boolean(getDishById(item.dishId)));

  const totalQty = cart.reduce((acc, item) => acc + item.quantity, 0);
  if (countBadge) countBadge.textContent = totalQty;

  const shiftStatus = checkShiftPreorderStatus(state.selectedShiftId, state.customerDateMode);

  if (cart.length === 0) {
    if (listEl) {
      listEl.innerHTML = `<div style="text-align:center; padding: 0.9rem 0.5rem; color: var(--text-muted); font-size: 0.82rem; background: var(--bg-subtle); border-radius: var(--radius-xs);">Chưa có món nào. Hãy chọn món bên trái nhé!</div>`;
    }
    if (totalPortionsEl) totalPortionsEl.textContent = '0 suất';
    if (totalPriceEl) totalPriceEl.textContent = '0đ';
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
  if (submitBtn) {
    submitBtn.disabled = !shiftStatus.isOpen;
    submitBtn.textContent = shiftStatus.isOpen
      ? `Đặt Trước Ngay • ${formatVND(totalAmount)}`
      : 'Ca Đã Khóa — Chọn Ngày Mai Hoặc Ca Khác';
  }
}

function submitCustomerPreorder(event) {
  event.preventDefault();
  const shiftStatus = checkShiftPreorderStatus(state.selectedShiftId, state.customerDateMode);
  if (!shiftStatus.isOpen) {
    showToast('Ca nhận này đã khóa sổ! Hãy chọn Ngày mai hoặc ca khác.');
    return;
  }
  if (cart.length === 0) {
    showToast('Vui lòng chọn ít nhất 1 món!');
    return;
  }

  const nameInput = document.getElementById('cust-name-input');
  const phoneInput = document.getElementById('cust-phone-input');
  const paymentInput = document.getElementById('cust-payment-input');

  const customerName = nameInput.value.trim() || 'Khách đặt trước';
  const customerPhone = phoneInput.value.trim() || '0988776655';
  const paymentMethod = paymentInput.value;
  const serviceDate = getCustomerTargetDateISO();

  const newOrder = {
    id: 'BX-' + Math.floor(1040 + Math.random() * 8900),
    serviceDate,
    orderTime: state.simulatedTime,
    customerName,
    customerPhone,
    shiftId: state.selectedShiftId,
    hubId: state.selectedHubId,
    paymentMethod,
    fulfillmentStatus: 'NEW',
    items: cart.map(item => {
      const dish = getDishById(item.dishId);
      return {
        dishId: item.dishId,
        quantity: item.quantity,
        price: dish ? dish.price : 0
      };
    })
  };

  state.orders.unshift(newOrder);
  state.adminFilterShiftId = state.selectedShiftId;
  saveState();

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
  showToast(`Đặt món thành công! Mã đơn: ${newOrder.id} (Ngày nhận: ${formatShortDateVN(serviceDate)})`);
}

/* ==========================================================================
   ADMIN VIEW: ĐIỀU HƯỚNG 7 TABS & BẢNG CHỈ SỐ KPI TRONG NGÀY
   ========================================================================== */
function switchAdminTab(tabId) {
  state.adminActiveTab = tabId;
  saveState(true);
  renderAdminDashboard();
}

function renderAdminDashboard() {
  ensureValidSelections();
  syncNavbarDateTimeInputs();

  const tabIds = ['TAB_ORDERS', 'TAB_HUB', 'TAB_JIT', 'TAB_MENU', 'TAB_BOM', 'TAB_CONFIG', 'TAB_ARCHIVE'];
  tabIds.forEach(id => {
    const btn = document.getElementById('btn-' + id);
    const pane = document.getElementById('pane-' + id);
    if (btn && pane) {
      if (state.adminActiveTab === id) {
        btn.classList.add('active');
        pane.classList.remove('hidden');
      } else {
        btn.classList.remove('active');
        pane.classList.add('hidden');
      }
    }
  });

  renderAdminKPIs();
  renderAdminOrdersTab();
  renderAdminHubTab();
  renderAdminJitTab();
  renderAdminMenuTab();
  renderAdminBomTab();
  renderAdminConfigTab();
  renderAdminArchiveTab();
}

function renderAdminKPIs() {
  const todayAllOrders = getWorkingDayOrders();
  const shiftOrders = todayAllOrders.filter(o => o.shiftId === state.adminFilterShiftId);
  const archivedOrders = getArchivedOrders();
  const futureOrders = state.orders.filter(o => o.serviceDate > state.simulatedDate);

  let totalPortions = 0;
  let totalRevenue = 0;
  let packedOrMore = 0;
  let deliveredCount = 0;

  shiftOrders.forEach(o => {
    if (o.fulfillmentStatus !== 'NEW') packedOrMore += 1;
    if (o.fulfillmentStatus === 'DELIVERED') deliveredCount += 1;
    o.items.forEach(i => {
      totalPortions += i.quantity;
      totalRevenue += i.quantity * i.price;
    });
  });

  const shift = getShiftById(state.adminFilterShiftId);

  document.getElementById('kpi-total-orders').textContent = `${shiftOrders.length} đơn`;
  document.getElementById('kpi-orders-sub').textContent =
    `${shift.shortName} • Cả ngày ${formatShortDateVN(state.simulatedDate)}: ${todayAllOrders.length} đơn${futureOrders.length > 0 ? ` (+${futureOrders.length} đơn ngày mai)` : ''}`;

  document.getElementById('kpi-total-portions').textContent = `${totalPortions} suất`;
  document.getElementById('kpi-portions-sub').textContent =
    `Doanh thu ca: ${formatVND(totalRevenue)}`;

  document.getElementById('kpi-fulfillment-progress').textContent = `${packedOrMore} / ${shiftOrders.length} đã đóng`;
  document.getElementById('kpi-fulfillment-sub').textContent =
    `Đã trả tới tay khách: ${deliveredCount}/${shiftOrders.length} đơn`;

  document.getElementById('kpi-archive-count').textContent = `${archivedOrders.length} đơn cũ`;
  const uniqueArchivedDays = new Set(archivedOrders.map(o => o.serviceDate)).size;
  document.getElementById('kpi-archive-sub').textContent =
    `Lưu kho qua ${uniqueArchivedDays} ngày hoạt động trước`;

  const todayBadge = document.getElementById('admin-today-orders-badge');
  const archiveBadge = document.getElementById('admin-archive-tab-badge');
  if (todayBadge) todayBadge.textContent = todayAllOrders.length;
  if (archiveBadge) archiveBadge.textContent = archivedOrders.length;
}

/* ==========================================================================
   ADMIN TAB 1: ĐƠN TRONG NGÀY & BIỂU ĐỒ DÒNG ĐƠN GỬI ĐẾN
   ========================================================================== */
function renderAdminOrdersTab() {
  const tbody = document.getElementById('admin-orders-tbody');
  const countEl = document.getElementById('admin-orders-count');
  const dateLabelEl = document.getElementById('today-orders-date-label');
  const filterSelect = document.getElementById('admin-orders-filter-select');
  const inflowEl = document.getElementById('today-inflow-analytics');

  if (dateLabelEl) dateLabelEl.textContent = formatDateVN(state.simulatedDate);
  if (!tbody) return;

  const todayOrders = getWorkingDayOrders();

  if (filterSelect) {
    const currentFilter = filterSelect.value || state.adminOrdersFilter || 'ALL';
    filterSelect.innerHTML = [
      `<option value="ALL" ${currentFilter === 'ALL' ? 'selected' : ''}>Tất cả các ca hôm nay (${todayOrders.length} đơn)</option>`,
      ...state.shifts.map(s => {
        const cnt = todayOrders.filter(o => o.shiftId === s.id).length;
        return `<option value="${s.id}" ${currentFilter === s.id ? 'selected' : ''}>${s.shortName || s.name} (${cnt} đơn)</option>`;
      })
    ].join('');
    state.adminOrdersFilter = filterSelect.value;
  }

  const filterVal = state.adminOrdersFilter || 'ALL';
  const filteredOrders = filterVal === 'ALL'
    ? todayOrders
    : todayOrders.filter(o => o.shiftId === filterVal);

  if (countEl) {
    countEl.textContent = `${filteredOrders.length} đơn trong ngày ${formatDateVN(state.simulatedDate)}`;
  }

  // Biểu đồ phân bổ thời gian đặt hàng & mật độ suất theo điểm giao
  if (inflowEl) {
    if (filteredOrders.length === 0) {
      inflowEl.innerHTML = `
        <div style="grid-column: 1 / -1; text-align:center; padding:0.75rem; color:var(--text-secondary); font-size:0.83rem;">
          🌤️ Ngày <strong>${formatDateVN(state.simulatedDate)}</strong> hiện có <strong>0 đơn</strong> (đã được làm mới hoàn toàn). Các đơn của ngày trước đã nằm an toàn trong tab <strong>🗄️ 7. Kho Dữ Liệu Lịch Sử</strong>!
        </div>
      `;
    } else {
      // Thống kê theo khung giờ khách bấm đặt
      const buckets = [
        { label: 'Trước 07:30', min: 0, max: 449, count: 0, portions: 0 },
        { label: '07:30 – 08:00', min: 450, max: 480, count: 0, portions: 0 },
        { label: '08:01 – 08:30', min: 481, max: 510, count: 0, portions: 0 },
        { label: 'Sau 08:30', min: 511, max: 1440, count: 0, portions: 0 }
      ];
      filteredOrders.forEach(o => {
        const m = timeToMinutes(o.orderTime || '08:00');
        const p = o.items.reduce((s, i) => s + i.quantity, 0);
        const b = buckets.find(bk => m >= bk.min && m <= bk.max) || buckets[buckets.length - 1];
        b.count += 1;
        b.portions += p;
      });
      const maxBucketPortions = Math.max(1, ...buckets.map(b => b.portions));

      // Thống kê theo điểm nhận kèm giờ xuất xe
      const hubStats = state.hubs.map(h => {
        const list = filteredOrders.filter(o => o.hubId === h.id);
        const portions = list.reduce((acc, o) => acc + o.items.reduce((s, i) => s + i.quantity, 0), 0);
        const refShift = getShiftById(filterVal === 'ALL' ? state.adminFilterShiftId : filterVal);
        const tl = calcHubDispatchTimeline(refShift, h, portions);
        return { hub: h, count: list.length, portions, dispatchStr: tl.dispatchStr };
      }).filter(x => x.count > 0).sort((a, b) => a.dispatchStr.localeCompare(b.dispatchStr));

      const maxHubPortions = Math.max(1, ...hubStats.map(h => h.portions));

      inflowEl.innerHTML = `
        <div>
          <div class="inflow-box-title">⏱️ Nhịp độ đơn gửi đến theo khung giờ đặt</div>
          ${buckets.map(b => `
            <div class="inflow-bar-row">
              <span style="font-family:var(--font-mono); color:var(--text-secondary);">${b.label}</span>
              <div class="inflow-bar-track">
                <div class="inflow-bar-fill" style="width:${Math.round((b.portions / maxBucketPortions) * 100)}%;"></div>
              </div>
              <strong style="text-align:right; font-family:var(--font-mono);">${b.count}đ (${b.portions}s)</strong>
            </div>
          `).join('')}
        </div>
        <div>
          <div class="inflow-box-title">🚀 Quy đổi Giờ Xuất Xe theo khoảng cách từng tuyến</div>
          ${hubStats.map(hs => `
            <div class="inflow-bar-row" style="grid-template-columns: 155px 1fr 95px;">
              <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${hs.hub.name}">
                <strong>${hs.dispatchStr}</strong> • ${hs.hub.name}
              </span>
              <div class="inflow-bar-track">
                <div class="inflow-bar-fill" style="width:${Math.round((hs.portions / maxHubPortions) * 100)}%;"></div>
              </div>
              <strong style="text-align:right; font-family:var(--font-mono); color:var(--orange-600);">${hs.count}đ / ${hs.portions}s</strong>
            </div>
          `).join('')}
        </div>
      `;
    }
  }

  if (filteredOrders.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:1.5rem;">Chưa có đơn hàng nào trong ngày ${formatDateVN(state.simulatedDate)}. Hãy đặt thử 1 đơn ở giao diện Khách hàng!</td></tr>`;
    return;
  }

  tbody.innerHTML = filteredOrders.map(order => {
    const shift = getShiftById(order.shiftId);
    const hub = getHubById(order.hubId);
    const tl = calcHubDispatchTimeline(shift, hub, 5);
    const itemsDesc = order.items.map(i => {
      const d = getDishById(i.dishId);
      return `${d ? d.name : 'Món ăn'} (x${i.quantity})`;
    }).join(', ');
    const total = order.items.reduce((sum, i) => sum + i.price * i.quantity, 0);

    return `
      <tr>
        <td>
          <strong>${order.id}</strong>
          <div style="font-size:0.73rem; color:var(--text-muted); font-family:var(--font-mono);">Đặt lúc ${order.orderTime}</div>
        </td>
        <td>
          <strong>${order.customerName}</strong>
          <div style="font-size:0.75rem; color:var(--text-secondary);">📞 ${order.customerPhone}</div>
        </td>
        <td>
          <span class="badge badge-green">${shift.shortName}</span>
          <div style="font-size:0.73rem; color:var(--orange-700); font-weight:700; margin-top:3px; font-family:var(--font-mono);">
            🚀 Xuất xe: ${tl.dispatchStr}
          </div>
        </td>
        <td>
          <strong>${hub.name}</strong>
          <div style="font-size:0.72rem; color:var(--text-muted);">🛵 Đi đường ${hub.travelMinutes || 12} phút</div>
        </td>
        <td>${itemsDesc}</td>
        <td>${getFulfillmentBadgeHtml(order.fulfillmentStatus)}</td>
        <td>
          <strong style="color:var(--orange-600); font-family:var(--font-mono);">${formatVND(total)}</strong>
          <div style="font-size:0.71rem; color:var(--text-muted);">${order.paymentMethod}</div>
        </td>
      </tr>
    `;
  }).join('');
}

/* ==========================================================================
   ADMIN TAB 2: BẢNG ĐIỀU PHỐI XUẤT HÀNG & KIỂM ĐẾM 2 LỚP CHỐNG SÓT ĐƠN
   ========================================================================== */
function renderAdminHubTab() {
  const shiftSelects = document.querySelectorAll('.admin-shift-filter-select');
  shiftSelects.forEach(sel => {
    sel.innerHTML = state.shifts.map(s =>
      `<option value="${s.id}" ${s.id === state.adminFilterShiftId ? 'selected' : ''}>${s.name}</option>`
    ).join('');
  });

  const shift = getShiftById(state.adminFilterShiftId);
  const todayShiftOrders = getWorkingDayOrders().filter(o => o.shiftId === state.adminFilterShiftId);
  const hubContainer = document.getElementById('admin-hub-density-grid');
  const stripEl = document.getElementById('dispatch-priority-strip');
  if (!hubContainer) return;

  const currentMins = timeToMinutes(state.simulatedTime);

  // Tính toán thông tin điều phối cho từng điểm giao và SẮP XẾP THEO GIỜ PHẢI XUẤT XE SỚM NHẤT
  const hubBatches = state.hubs.map(hub => {
    const ordersAtHub = todayShiftOrders.filter(o => o.hubId === hub.id);
    const portionCount = ordersAtHub.reduce((acc, o) => acc + o.items.reduce((s, i) => s + i.quantity, 0), 0);
    const hubRevenue = ordersAtHub.reduce((acc, o) => acc + o.items.reduce((s, i) => s + i.quantity * i.price, 0), 0);
    const timeline = calcHubDispatchTimeline(shift, hub, portionCount);

    const packedCount = ordersAtHub.filter(o => o.fulfillmentStatus !== 'NEW').length;
    const shippingOrDoneCount = ordersAtHub.filter(o => o.fulfillmentStatus === 'SHIPPING' || o.fulfillmentStatus === 'DELIVERED').length;
    const deliveredCount = ordersAtHub.filter(o => o.fulfillmentStatus === 'DELIVERED').length;

    let urgencyClass = '';
    let statusBadgeHtml = '';
    if (ordersAtHub.length === 0) {
      statusBadgeHtml = `<span class="badge" style="background:var(--bg-subtle); color:var(--text-muted);">⚪ Chưa có đơn ca này</span>`;
    } else if (deliveredCount === ordersAtHub.length) {
      urgencyClass = 'completed-batch';
      statusBadgeHtml = `<span class="badge badge-green">✅ Đã giao đủ 100% (${deliveredCount}/${ordersAtHub.length})</span>`;
    } else if (shippingOrDoneCount === ordersAtHub.length) {
      statusBadgeHtml = `<span class="badge badge-info">🛵 Xe đã xuất bến • Đã trả ${deliveredCount}/${ordersAtHub.length}</span>`;
    } else if (currentMins >= timeline.dispatchMins) {
      urgencyClass = 'urgent-red';
      statusBadgeHtml = `<span class="badge badge-danger">🔴 QUÁ GIỜ XUẤT XE (${timeline.dispatchStr})!</span>`;
    } else if (timeline.dispatchMins - currentMins <= 25) {
      urgencyClass = 'urgent-orange';
      statusBadgeHtml = `<span class="badge badge-warning">🟠 Sắp tới giờ xuất xe (Còn ${timeline.dispatchMins - currentMins}p)</span>`;
    } else {
      statusBadgeHtml = `<span class="badge badge-green">🟢 Đang chuẩn bị (Xuất lúc ${timeline.dispatchStr})</span>`;
    }

    return {
      hub,
      ordersAtHub,
      portionCount,
      hubRevenue,
      timeline,
      packedCount,
      shippingOrDoneCount,
      deliveredCount,
      urgencyClass,
      statusBadgeHtml
    };
  }).sort((a, b) => {
    // Ưu tiên điểm có đơn lên trên, sau đó xếp tuyến phải xuất xe sớm nhất lên đầu tiên!
    if ((a.ordersAtHub.length > 0) !== (b.ordersAtHub.length > 0)) {
      return a.ordersAtHub.length > 0 ? -1 : 1;
    }
    return a.timeline.dispatchMins - b.timeline.dispatchMins;
  });

  // Render Thanh thứ tự ưu tiên xuất chuyến
  if (stripEl) {
    const activeRoutes = hubBatches.filter(b => b.ordersAtHub.length > 0);
    if (activeRoutes.length === 0) {
      stripEl.innerHTML = `<span style="font-size:0.8rem; color:var(--text-secondary);">Chưa có chuyến xe nào cần điều phối cho <strong>${shift.shortName}</strong> ngày <strong>${formatDateVN(state.simulatedDate)}</strong>.</span>`;
    } else {
      stripEl.innerHTML = `
        <strong style="font-size:0.78rem; color:var(--green-900); white-space:nowrap;">🚦 Thứ tự ưu tiên xuất bến:</strong>
        ${activeRoutes.map((b, idx) => `
          <div class="dispatch-route-pill">
            <span class="badge badge-orange">#${idx + 1}</span>
            <strong style="font-family:var(--font-mono); color:var(--orange-700);">${b.timeline.dispatchStr}</strong>
            <span>${b.hub.name} (${b.ordersAtHub.length} đơn)</span>
          </div>
        `).join('<span>→</span>')}
      `;
    }
  }

  const dateCode = state.simulatedDate.slice(5).replace('-', '');

  hubContainer.innerHTML = hubBatches.map((batch, idx) => {
    const { hub, ordersAtHub, portionCount, hubRevenue, timeline, packedCount, shippingOrDoneCount, deliveredCount, urgencyClass, statusBadgeHtml } = batch;
    const orderCount = ordersAtHub.length;
    const lotCode = `LOT-${dateCode}-${hub.id.replace('HUB_', '')}`;
    const searchVal = hubSearchQueries[hub.id] || '';
    const qLower = searchVal.trim().toLowerCase();

    const visibleOrders = qLower
      ? ordersAtHub.filter(o =>
          o.id.toLowerCase().includes(qLower) ||
          o.customerName.toLowerCase().includes(qLower) ||
          o.customerPhone.toLowerCase().includes(qLower)
        )
      : ordersAtHub;

    const packPct = orderCount > 0 ? Math.round((packedCount / orderCount) * 100) : 0;
    const missingPackCount = orderCount - packedCount;

    const checklistHtml = orderCount === 0
      ? `<div style="font-size:0.78rem; color:var(--text-muted); padding:0.75rem 0.25rem; text-align:center;">Không có đơn cần giao tại điểm này trong ca đang chọn.</div>`
      : (visibleOrders.length === 0
          ? `<div style="font-size:0.78rem; color:var(--text-muted); padding:0.65rem; text-align:center;">Không tìm thấy SĐT/Tên khớp "${searchVal}".</div>`
          : visibleOrders.map(o => {
              const dishText = o.items.map(i => {
                const d = getDishById(i.dishId);
                return `${d ? d.name : 'Món'} <strong>x${i.quantity}</strong>`;
              }).join(', ');

              let actionBtnHtml = '';
              if (o.fulfillmentStatus === 'NEW') {
                actionBtnHtml = `<button type="button" class="btn btn-primary btn-xs" onclick="setOrderFulfillment('${o.id}', 'PACKED')">📦 Đóng thùng</button>`;
              } else if (o.fulfillmentStatus === 'PACKED') {
                actionBtnHtml = `
                  <div style="display:flex; align-items:center; gap:0.25rem;">
                    <span class="badge badge-warning">📦 Trong thùng</span>
                    <button type="button" class="btn btn-outline btn-xs" title="Hoàn tác" onclick="setOrderFulfillment('${o.id}', 'NEW')">↩️</button>
                  </div>
                `;
              } else if (o.fulfillmentStatus === 'SHIPPING') {
                actionBtnHtml = `<button type="button" class="btn btn-accent btn-xs" onclick="setOrderFulfillment('${o.id}', 'DELIVERED')">✅ Giao khách</button>`;
              } else {
                actionBtnHtml = `
                  <div style="display:flex; align-items:center; gap:0.25rem;">
                    <span class="badge badge-green">✅ Đã nhận</span>
                    <button type="button" class="btn btn-outline btn-xs" title="Hoàn tác" onclick="setOrderFulfillment('${o.id}', 'SHIPPING')">↩️</button>
                  </div>
                `;
              }

              return `
                <div class="checklist-order-row">
                  <div style="flex:1; min-width:0;">
                    <div style="font-weight:700; color:var(--text-main);">
                      <span style="font-family:var(--font-mono); color:var(--green-800);">${o.id}</span> • ${o.customerName}
                      <span style="font-family:var(--font-mono); color:var(--orange-700);">(${o.customerPhone})</span>
                    </div>
                    <div style="color:var(--text-secondary); font-size:0.74rem; margin-top:1px;">${dishText}</div>
                  </div>
                  <div style="flex-shrink:0;">${actionBtnHtml}</div>
                </div>
              `;
            }).join('')
        );

    return `
      <div class="hub-card ${urgencyClass}">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem;">
          <div>
            <div style="display:flex; align-items:center; gap:0.35rem; margin-bottom:0.3rem;">
              <span class="badge badge-orange">Ưu tiên #${idx + 1}</span>
              <span style="font-family:var(--font-mono); font-size:0.72rem; color:var(--text-muted); font-weight:700;">${lotCode}</span>
            </div>
            <h4 style="font-size:0.98rem; font-weight:800; color:var(--text-main);">${hub.name}</h4>
          </div>
          ${statusBadgeHtml}
        </div>

        <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:0.3rem;">
          📍 Điểm hẹn: ${hub.spotNote} • 🛵 Đi đường: <strong>${timeline.travelMins} phút</strong><br/>
          👤 Phụ trách: <strong>${hub.shipperName}</strong>
        </div>

        <!-- Trục quy đổi ngược: Đóng thùng -> Xuất xe -> Tới điểm nhận -->
        <div class="dispatch-timeline-box">
          <div>📦 Đóng: <strong>${timeline.packStartStr}</strong></div>
          <span>→</span>
          <div style="color:var(--orange-700);">🚀 Xuất xe: <strong>${timeline.dispatchStr}</strong></div>
          <span>→</span>
          <div style="color:var(--green-800);">📍 Khách nhận: <strong>${timeline.deliveryStr}</strong></div>
        </div>

        <!-- Tiến độ Kiểm đếm Chống Sót Đơn -->
        <div class="checklist-progress-wrap">
          <div style="display:flex; justify-content:space-between; font-size:0.76rem; font-weight:700;">
            <span>🔍 Kiểm đếm thùng: <strong style="color:${missingPackCount > 0 ? 'var(--orange-600)' : 'var(--green-700)'};">${packedCount}/${orderCount} đơn</strong> (${portionCount} suất)</span>
            <span>Đã trả khách: <strong>${deliveredCount}/${orderCount}</strong></span>
          </div>
          <div class="checklist-bar-track">
            <div class="checklist-bar-fill" style="width:${packPct}%;"></div>
          </div>
        </div>

        ${orderCount > 0 ? `
          <div style="margin-bottom:0.5rem;">
            <input
              type="search"
              class="form-control"
              style="padding:0.38rem 0.65rem; font-size:0.77rem;"
              placeholder="🔎 Tìm nhanh SĐT (4 số cuối), tên khách hoặc mã đơn..."
              value="${searchVal}"
              oninput="handleHubOrderSearch('${hub.id}', this.value)"
            />
          </div>
        ` : ''}

        <div class="hub-orders-checklist">
          ${checklistHtml}
        </div>

        ${orderCount > 0 ? `
          <div style="display:flex; align-items:center; justify-content:space-between; gap:0.4rem; flex-wrap:wrap; margin-top:auto; padding-top:0.5rem; border-top:1px solid var(--border-color);">
            <button type="button" class="btn btn-outline btn-xs" onclick="packAllOrdersAtHub('${hub.id}')">
              📦 Kiểm đủ tất cả (${orderCount})
            </button>
            <button type="button" class="btn btn-primary btn-xs" onclick="dispatchHubVehicle('${hub.id}')">
              🚀 Xuất xe đi giao
            </button>
            <button type="button" class="btn btn-accent btn-xs" onclick="deliverAllAtHub('${hub.id}')">
              ✅ Đã trả hết tại cổng
            </button>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');
}

function handleHubOrderSearch(hubId, query) {
  hubSearchQueries[hubId] = query;
  renderAdminHubTab();
  // Khôi phục con trỏ vào đúng ô tìm kiếm sau khi cập nhật DOM
  const inputs = document.querySelectorAll('#admin-hub-density-grid input[type="search"]');
  inputs.forEach(inp => {
    if (inp.getAttribute('oninput') && inp.getAttribute('oninput').includes(`'${hubId}'`)) {
      inp.focus();
      const len = inp.value.length;
      inp.setSelectionRange(len, len);
    }
  });
}

function setOrderFulfillment(orderId, newStatus) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) return;
  order.fulfillmentStatus = newStatus;
  saveState();
  renderAdminKPIs();
  renderAdminOrdersTab();
  renderAdminHubTab();
}

function packAllOrdersAtHub(hubId) {
  const list = getWorkingDayOrders().filter(o => o.shiftId === state.adminFilterShiftId && o.hubId === hubId);
  let changed = 0;
  list.forEach(o => {
    if (o.fulfillmentStatus === 'NEW') {
      o.fulfillmentStatus = 'PACKED';
      changed += 1;
    }
  });
  saveState();
  renderAdminKPIs();
  renderAdminOrdersTab();
  renderAdminHubTab();
  showToast(changed > 0 ? `Đã tích đóng thùng đủ ${list.length}/${list.length} đơn!` : 'Tất cả đơn tại điểm này đã được đóng thùng.');
}

function dispatchHubVehicle(hubId) {
  const hub = getHubById(hubId);
  const list = getWorkingDayOrders().filter(o => o.shiftId === state.adminFilterShiftId && o.hubId === hubId);
  if (list.length === 0) return;

  // CHỐT CHẶN CHỐNG SÓT ĐƠN: Không cho xuất xe nếu còn đơn chưa được tích đóng vào thùng!
  const unpacked = list.filter(o => o.fulfillmentStatus === 'NEW');
  if (unpacked.length > 0) {
    showToast(`⚠️ CHỐNG SÓT ĐƠN: Còn ${unpacked.length} đơn (${unpacked.map(u => u.id).join(', ')}) chưa đóng vào thùng tại ${hub.name}!`);
    return;
  }

  list.forEach(o => {
    if (o.fulfillmentStatus === 'PACKED') {
      o.fulfillmentStatus = 'SHIPPING';
    }
  });
  saveState();
  renderAdminKPIs();
  renderAdminOrdersTab();
  renderAdminHubTab();
  showToast(`🚀 Đã xác nhận xuất xe cho lô ${hub.name} (${list.length} đơn đầy đủ, không sót)!`);
}

function deliverAllAtHub(hubId) {
  const hub = getHubById(hubId);
  const list = getWorkingDayOrders().filter(o => o.shiftId === state.adminFilterShiftId && o.hubId === hubId);
  if (list.length === 0) return;
  const unpacked = list.filter(o => o.fulfillmentStatus === 'NEW');
  if (unpacked.length > 0) {
    showToast(`⚠️ Còn ${unpacked.length} đơn chưa đóng thùng/xuất xe! Hãy kiểm đếm trước.`);
    return;
  }
  list.forEach(o => {
    o.fulfillmentStatus = 'DELIVERED';
  });
  saveState();
  renderAdminKPIs();
  renderAdminOrdersTab();
  renderAdminHubTab();
  showToast(`✅ Đã hoàn tất trả 100% đơn (${list.length} đơn) tại ${hub.name}!`);
}

/* ==========================================================================
   ADMIN TAB 3: DỰ BÁO VẬT TƯ TRONG NGÀY & LỊCH NẤU JIT KHỚP CHUYẾN SỚM NHẤT
   ========================================================================== */
function handleAdminShiftFilterChange(shiftId) {
  state.adminFilterShiftId = shiftId;
  saveState(true);
  renderAdminDashboard();
}

function renderAdminJitTab() {
  const shiftSelects = document.querySelectorAll('.admin-shift-filter-select');
  shiftSelects.forEach(sel => {
    sel.innerHTML = state.shifts.map(s =>
      `<option value="${s.id}" ${s.id === state.adminFilterShiftId ? 'selected' : ''}>${s.name}</option>`
    ).join('');
  });

  const shift = getShiftById(state.adminFilterShiftId);
  // CHỈ LẤY ĐƠN CỦA NGÀY ĐANG VẬN HÀNH
  const shiftOrders = getWorkingDayOrders().filter(o => o.shiftId === state.adminFilterShiftId);

  const dishCountMap = {};
  shiftOrders.forEach(order => {
    order.items.forEach(item => {
      dishCountMap[item.dishId] = (dishCountMap[item.dishId] || 0) + item.quantity;
    });
  });

  // Tìm mốc bắt đầu đóng thùng của tuyến phải đi SỚM NHẤT trong ca này để bếp nấu kịp!
  let earliestPackMins = shift.deliveryHour * 60 + shift.deliveryMinute - 25;
  const activeHubIds = [...new Set(shiftOrders.map(o => o.hubId))];
  if (activeHubIds.length > 0) {
    const packTimes = activeHubIds.map(hid => {
      const h = getHubById(hid);
      const pCount = shiftOrders.filter(o => o.hubId === hid).reduce((acc, o) => acc + o.items.reduce((s, i) => s + i.quantity, 0), 0);
      return calcHubDispatchTimeline(shift, h, pCount).packStartMins;
    });
    earliestPackMins = Math.min(...packTimes);
  }

  const materialTotals = {};
  const dishSummaryRows = [];

  Object.keys(dishCountMap).forEach(dishId => {
    const qty = dishCountMap[dishId];
    const dish = getDishById(dishId);
    if (!dish || qty <= 0) return;

    const batchCookMinutes = Math.ceil((qty * dish.prepMinutesPerPortion) / 1.5 + 12);
    dishSummaryRows.push({
      dish,
      qty,
      batchCookMinutes
    });

    (dish.bom || []).forEach(bomItem => {
      const key = `${bomItem.name.toLowerCase()}__${bomItem.unit}`;
      if (!materialTotals[key]) {
        materialTotals[key] = {
          name: bomItem.name,
          unit: bomItem.unit,
          totalAmount: 0,
          usedInDishes: []
        };
      }
      const needed = qty * bomItem.amount;
      materialTotals[key].totalAmount += needed;
      materialTotals[key].usedInDishes.push(`${dish.name} (${qty} suất × ${bomItem.amount}${bomItem.unit})`);
    });
  });

  const jitContainer = document.getElementById('admin-jit-schedule-container');
  if (jitContainer) {
    if (dishSummaryRows.length === 0) {
      jitContainer.innerHTML = `<div style="padding:1rem; color:var(--text-muted);">Ngày ${formatDateVN(state.simulatedDate)} chưa có đơn trong ca này — Không phát sinh lệnh nấu.</div>`;
    } else {
      jitContainer.innerHTML = dishSummaryRows.map(row => {
        const startCookMins = earliestPackMins - row.batchCookMinutes;
        const startPrepMins = startCookMins - 20;
        return `
          <div class="jit-card">
            <div>
              <div style="font-weight:800; font-size:0.95rem; color:var(--green-900);">
                🍱 ${row.dish.name} — <span style="color:var(--orange-600);">${row.qty} suất hôm nay</span>
              </div>
              <div style="font-size:0.76rem; color:var(--text-secondary); margin-top:0.2rem;">
                Định mức: ${row.dish.prepMinutesPerPortion}p/suất • Nấu mẻ JIT: ~${row.batchCookMinutes} phút
              </div>
            </div>
            <div class="jit-time-steps">
              <div class="jit-step-pill">
                <span style="color:var(--text-muted);">Sơ chế:</span> <strong>${minutesToTimeStr(startPrepMins)}</strong>
              </div>
              <span>→</span>
              <div class="jit-step-pill" style="border-color:var(--orange-500); background:var(--orange-50);">
                <span style="color:var(--orange-700);">🔥 Bật bếp:</span> <strong style="color:var(--orange-600);">${minutesToTimeStr(startCookMins)}</strong>
              </div>
              <span>→</span>
              <div class="jit-step-pill" style="border-color:var(--green-600); background:var(--green-50);">
                <span style="color:var(--green-800);">📦 Giao đóng thùng:</span> <strong style="color:var(--green-700);">${minutesToTimeStr(earliestPackMins)}</strong>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  const mrpTbody = document.getElementById('admin-mrp-tbody');
  const materialsList = Object.values(materialTotals);
  if (mrpTbody) {
    if (materialsList.length === 0) {
      mrpTbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:var(--text-muted); padding:1.25rem;">Chưa phát sinh nguyên vật liệu cần mua cho ngày ${formatDateVN(state.simulatedDate)}.</td></tr>`;
    } else {
      mrpTbody.innerHTML = materialsList.map((mat, idx) => {
        let displayQty = `${mat.totalAmount.toLocaleString('vi-VN')} ${mat.unit}`;
        if (mat.unit === 'gram' && mat.totalAmount >= 1000) {
          displayQty = `${(mat.totalAmount / 1000).toFixed(2)} kg (${mat.totalAmount.toLocaleString('vi-VN')} g)`;
        } else if (mat.unit === 'ml' && mat.totalAmount >= 1000) {
          displayQty = `${(mat.totalAmount / 1000).toFixed(2)} lít (${mat.totalAmount.toLocaleString('vi-VN')} ml)`;
        }

        return `
          <tr>
            <td><strong>#${idx + 1}</strong></td>
            <td><strong>${mat.name}</strong></td>
            <td><span class="badge badge-orange" style="font-size:0.83rem;">${displayQty}</span></td>
            <td style="font-size:0.77rem; color:var(--text-secondary);">${mat.usedInDishes.join(' + ')}</td>
          </tr>
        `;
      }).join('');
    }
  }
}

/* ==========================================================================
   ADMIN TAB 4: QUẢN LÝ THỰC ĐƠN & CẬP NHẬT HÌNH ẢNH
   ========================================================================== */
function renderAdminMenuTab() {
  const tbody = document.getElementById('admin-menu-tbody');
  if (!tbody) return;
  tbody.innerHTML = state.dishes.map(dish => `
    <tr>
      <td>
        <img src="${dish.image}" alt="${dish.name}" style="width:68px; height:50px; object-fit:cover; border-radius:8px; border:1px solid var(--border-color);" onerror="this.src='https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=800&q=80'" />
      </td>
      <td>
        <strong>${dish.name}</strong>
        <div style="font-size:0.75rem; color:var(--text-secondary); max-width:300px;">${dish.description}</div>
      </td>
      <td><span class="badge badge-green">${dish.category}</span></td>
      <td><strong style="color:var(--orange-600);">${formatVND(dish.price)}</strong></td>
      <td>
        <button class="badge ${dish.available ? 'badge-green' : 'badge-danger'}" style="border:none; cursor:pointer;" onclick="toggleDishAvailability('${dish.id}')">
          ${dish.available ? '🟢 Đang mở bán' : '🔴 Tạm ngưng'}
        </button>
      </td>
      <td>
        <div style="display:flex; gap:0.4rem;">
          <button class="btn btn-outline btn-sm" onclick="startEditDish('${dish.id}')">✏️ Sửa & Đổi ảnh</button>
          <button class="btn btn-outline btn-sm" onclick="openBomForDish('${dish.id}')">⚖️ BOM</button>
        </div>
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
  const input = document.getElementById('dish-image-url-input');
  const preview = document.getElementById('dish-image-preview');
  input.value = url;
  preview.src = url;
  renderPresetThumbnails();
}

function handleImageUrlInput(url) {
  const preview = document.getElementById('dish-image-preview');
  if (url && url.trim()) preview.src = url.trim();
  renderPresetThumbnails();
}

function handleLocalImageUpload(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    const dataUrl = e.target.result;
    document.getElementById('dish-image-url-input').value = dataUrl;
    document.getElementById('dish-image-preview').src = dataUrl;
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
  const defaultImg = PRESET_IMAGES[0].url;
  document.getElementById('dish-image-url-input').value = defaultImg;
  document.getElementById('dish-image-preview').src = defaultImg;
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
    const newId = 'DISH_' + Date.now().toString().slice(-4);
    state.dishes.push({
      id: newId,
      name,
      category,
      price,
      calories,
      prepMinutesPerPortion: 2.5,
      available,
      description,
      image,
      bom: [
        { id: 'b_' + Date.now(), name: 'Gạo tám thơm ST25', amount: 130, unit: 'gram' },
        { id: 'b_' + (Date.now() + 1), name: 'Nguyên liệu chính', amount: 160, unit: 'gram' },
        { id: 'b_' + (Date.now() + 2), name: 'Rau củ tươi', amount: 90, unit: 'gram' }
      ]
    });
    state.bomSelectedDishId = newId;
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
  showToast(`Đã chuyển "${dish.name}" sang: ${dish.available ? 'Đang mở bán' : 'Tạm ngưng'}`);
}

/* ==========================================================================
   ADMIN TAB 5: THIẾT LẬP ĐỊNH MỨC MÓN ĂN - BOM
   ========================================================================== */
function openBomForDish(dishId) {
  state.bomSelectedDishId = dishId;
  switchAdminTab('TAB_BOM');
}

function renderAdminBomTab() {
  const selectEl = document.getElementById('bom-dish-select');
  if (!selectEl) return;

  if (!getDishById(state.bomSelectedDishId) && state.dishes.length > 0) {
    state.bomSelectedDishId = state.dishes[0].id;
  }

  selectEl.innerHTML = state.dishes.map(d =>
    `<option value="${d.id}" ${d.id === state.bomSelectedDishId ? 'selected' : ''}>${d.name} (${formatVND(d.price)})</option>`
  ).join('');

  const dish = getDishById(state.bomSelectedDishId);
  if (!dish) return;

  document.getElementById('bom-prep-time-input').value = dish.prepMinutesPerPortion;
  document.getElementById('bom-current-dish-title').textContent = dish.name;

  const tbody = document.getElementById('bom-ingredients-tbody');
  tbody.innerHTML = (dish.bom || []).map(item => `
    <tr>
      <td><strong>${item.name}</strong></td>
      <td>
        <input
          type="number"
          min="0.1"
          step="any"
          class="form-control"
          style="max-width:110px; padding:0.35rem 0.5rem;"
          value="${item.amount}"
          onchange="updateBomIngredientAmount('${dish.id}', '${item.id}', this.value)"
        />
      </td>
      <td><span class="badge badge-green">${item.unit} / 1 suất</span></td>
      <td>
        <button class="btn btn-outline btn-sm" onclick="removeBomIngredient('${dish.id}', '${item.id}')">🗑️ Xóa</button>
      </td>
    </tr>
  `).join('');
}

function handleBomDishChange(dishId) {
  state.bomSelectedDishId = dishId;
  saveState(true);
  renderAdminBomTab();
}

function saveDishPrepTime() {
  const dish = getDishById(state.bomSelectedDishId);
  if (!dish) return;
  const val = parseFloat(document.getElementById('bom-prep-time-input').value);
  if (val > 0) {
    dish.prepMinutesPerPortion = val;
    saveState();
    renderAdminDashboard();
    showToast(`Đã lưu thời gian chế biến "${dish.name}": ${val} phút/suất`);
  }
}

function updateBomIngredientAmount(dishId, bomItemId, newVal) {
  const dish = getDishById(dishId);
  if (!dish) return;
  const item = (dish.bom || []).find(b => b.id === bomItemId);
  if (item) {
    item.amount = parseFloat(newVal) || 0;
    saveState();
    renderAdminJitTab();
    showToast(`Đã cập nhật định lượng "${item.name}": ${item.amount} ${item.unit}/suất`);
  }
}

function addBomIngredient(event) {
  event.preventDefault();
  const dish = getDishById(state.bomSelectedDishId);
  if (!dish) return;

  const nameEl = document.getElementById('new-bom-name');
  const amountEl = document.getElementById('new-bom-amount');
  const unitEl = document.getElementById('new-bom-unit');

  const name = nameEl.value.trim();
  const amount = parseFloat(amountEl.value);
  const unit = unitEl.value;

  if (!name || !(amount > 0)) return;

  dish.bom = dish.bom || [];
  dish.bom.push({ id: 'bom_' + Date.now(), name, amount, unit });

  nameEl.value = '';
  amountEl.value = '';
  saveState();
  renderAdminDashboard();
  showToast(`Đã thêm "${name}" vào BOM món ${dish.name}`);
}

function removeBomIngredient(dishId, bomItemId) {
  const dish = getDishById(dishId);
  if (!dish) return;
  dish.bom = (dish.bom || []).filter(b => b.id !== bomItemId);
  saveState();
  renderAdminDashboard();
  showToast('Đã xóa nguyên liệu khỏi BOM');
}

/* ==========================================================================
   ADMIN TAB 6: THIẾT LẬP LINH ĐỘNG CA NHẬN & ĐỊA ĐIỂM GIAO (+ PHÚT ĐI ĐƯỜNG)
   ========================================================================== */
function renderAdminConfigTab() {
  const shiftsTbody = document.getElementById('admin-shifts-tbody');
  const hubsTbody = document.getElementById('admin-hubs-config-tbody');

  if (shiftsTbody) {
    shiftsTbody.innerHTML = state.shifts.map(s => {
      const cutoffStr = `${pad2(s.cutoffHour)}:${pad2(s.cutoffMinute)}`;
      const deliveryStr = `${pad2(s.deliveryHour)}:${pad2(s.deliveryMinute)}`;
      const isActive = s.active !== false;
      return `
        <tr>
          <td>
            <strong>${s.name}</strong>
            <div style="font-size:0.74rem; color:var(--text-muted);">Nhãn gọn: ${s.shortName}</div>
          </td>
          <td style="font-family:var(--font-mono); font-size:0.8rem;">
            <span style="color:var(--orange-600); font-weight:700;">Chốt ${cutoffStr}</span> → <strong style="color:var(--green-800);">Giao ${deliveryStr}</strong>
          </td>
          <td>
            <button type="button" class="badge ${isActive ? 'badge-green' : 'badge-danger'}" style="border:none; cursor:pointer;" onclick="toggleShiftActive('${s.id}')">
              ${isActive ? '🟢 Đang mở' : '⚪ Tạm ẩn'}
            </button>
          </td>
          <td>
            <div style="display:flex; gap:0.35rem;">
              <button type="button" class="btn btn-outline btn-sm" onclick="startEditShift('${s.id}')">✏️</button>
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
          <td>
            <strong>${h.name}</strong>
            <div style="font-size:0.74rem; color:var(--green-700); font-weight:600;">🏫 ${h.university}</div>
            <div style="font-size:0.73rem; color:var(--text-muted);">📍 ${h.spotNote}</div>
          </td>
          <td style="font-size:0.77rem;">
            <span class="badge badge-orange" style="margin-bottom:3px;">🛵 Xe chạy ${h.travelMinutes || 12} phút</span>
            <div style="color:var(--text-secondary);">${h.shipperName}</div>
          </td>
          <td>
            <button type="button" class="badge ${isActive ? 'badge-green' : 'badge-danger'}" style="border:none; cursor:pointer;" onclick="toggleHubActive('${h.id}')">
              ${isActive ? '🟢 Đang mở' : '⚪ Tạm ẩn'}
            </button>
          </td>
          <td>
            <div style="display:flex; gap:0.35rem;">
              <button type="button" class="btn btn-outline btn-sm" onclick="startEditHub('${h.id}')">✏️</button>
              <button type="button" class="btn btn-outline btn-sm" onclick="deleteHub('${h.id}')">🗑️</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }
}

function autoSuggestCutoffTime() {
  const deliveryEl = document.getElementById('shift-delivery-time');
  const cutoffEl = document.getElementById('shift-cutoff-time');
  if (!deliveryEl || !cutoffEl || !deliveryEl.value) return;
  cutoffEl.value = minutesToTimeStr(timeToMinutes(deliveryEl.value) - 150);
}

function startEditShift(shiftId) {
  const shift = state.shifts.find(s => s.id === shiftId);
  if (!shift) return;
  state.editingShiftId = shift.id;
  document.getElementById('shift-form-title').textContent = `✏️ Sửa ca: ${shift.shortName || shift.name}`;
  document.getElementById('shift-name-input').value = shift.name;
  document.getElementById('shift-short-input').value = shift.shortName || shift.name;
  document.getElementById('shift-delivery-time').value = `${pad2(shift.deliveryHour)}:${pad2(shift.deliveryMinute)}`;
  document.getElementById('shift-cutoff-time').value = `${pad2(shift.cutoffHour)}:${pad2(shift.cutoffMinute)}`;
  document.getElementById('shift-active-input').checked = shift.active !== false;
}

function resetShiftForm() {
  state.editingShiftId = null;
  const titleEl = document.getElementById('shift-form-title');
  if (!titleEl) return;
  titleEl.textContent = '+ Thêm ca nhận hàng mới';
  document.getElementById('shift-name-input').value = '';
  document.getElementById('shift-short-input').value = '';
  document.getElementById('shift-delivery-time').value = '16:30';
  document.getElementById('shift-cutoff-time').value = '14:00';
  document.getElementById('shift-active-input').checked = true;
}

function saveShiftForm(event) {
  event.preventDefault();
  const name = document.getElementById('shift-name-input').value.trim();
  const shortName = document.getElementById('shift-short-input').value.trim() || name;
  const [deliveryHour, deliveryMinute] = (document.getElementById('shift-delivery-time').value || '11:30').split(':').map(Number);
  const [cutoffHour, cutoffMinute] = (document.getElementById('shift-cutoff-time').value || '09:00').split(':').map(Number);
  const active = document.getElementById('shift-active-input').checked;

  if (!name) return;

  if (state.editingShiftId) {
    const existing = state.shifts.find(s => s.id === state.editingShiftId);
    if (existing) Object.assign(existing, { name, shortName, deliveryHour, deliveryMinute, cutoffHour, cutoffMinute, active });
    showToast(`Đã cập nhật "${shortName}"!`);
  } else {
    state.shifts.push({
      id: 'SHIFT_' + Date.now().toString().slice(-5),
      name,
      shortName,
      deliveryHour,
      deliveryMinute,
      cutoffHour,
      cutoffMinute,
      active
    });
    showToast(`Đã thêm ca nhận mới "${shortName}"!`);
  }

  ensureValidSelections();
  saveState();
  resetShiftForm();
  renderAdminDashboard();
  renderCustomerView();
}

function toggleShiftActive(shiftId) {
  const shift = state.shifts.find(s => s.id === shiftId);
  if (!shift) return;
  if (shift.active !== false && state.shifts.filter(s => s.active !== false).length <= 1) {
    showToast('Cần giữ lại ít nhất 1 ca nhận hàng đang mở!');
    return;
  }
  shift.active = shift.active === false;
  ensureValidSelections();
  saveState();
  renderAdminDashboard();
  renderCustomerView();
}

function deleteShift(shiftId) {
  if (state.shifts.length <= 1) {
    showToast('Không thể xóa hết tất cả các ca nhận hàng!');
    return;
  }
  state.shifts = state.shifts.filter(s => s.id !== shiftId);
  ensureValidSelections();
  saveState();
  resetShiftForm();
  renderAdminDashboard();
  renderCustomerView();
  showToast('Đã xóa ca nhận hàng');
}

function startEditHub(hubId) {
  const hub = state.hubs.find(h => h.id === hubId);
  if (!hub) return;
  state.editingHubId = hub.id;
  document.getElementById('hub-form-title').textContent = `✏️ Sửa điểm: ${hub.name}`;
  document.getElementById('hub-name-input').value = hub.name;
  document.getElementById('hub-uni-input').value = hub.university || '';
  document.getElementById('hub-spot-input').value = hub.spotNote || '';
  document.getElementById('hub-travel-input').value = hub.travelMinutes || 12;
  document.getElementById('hub-shipper-input').value = hub.shipperName || '';
  document.getElementById('hub-active-input').checked = hub.active !== false;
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
  document.getElementById('hub-shipper-input').value = '';
  document.getElementById('hub-active-input').checked = true;
}

function saveHubForm(event) {
  event.preventDefault();
  const name = document.getElementById('hub-name-input').value.trim();
  const university = document.getElementById('hub-uni-input').value.trim() || 'Điểm tập kết';
  const spotNote = document.getElementById('hub-spot-input').value.trim();
  const travelMinutes = Math.max(1, Number(document.getElementById('hub-travel-input').value) || 12);
  const shipperName = document.getElementById('hub-shipper-input').value.trim() || 'Đội xe Bếp Xanh';
  const active = document.getElementById('hub-active-input').checked;

  if (!name) return;

  if (state.editingHubId) {
    const existing = state.hubs.find(h => h.id === state.editingHubId);
    if (existing) Object.assign(existing, { name, university, spotNote, travelMinutes, shipperName, active });
    showToast(`Đã cập nhật "${name}" (Đi đường ${travelMinutes}p)!`);
  } else {
    state.hubs.push({
      id: 'HUB_' + Date.now().toString().slice(-5),
      name,
      university,
      spotNote,
      travelMinutes,
      shipperName,
      active
    });
    showToast(`Đã thêm điểm nhận "${name}" (Đi đường ${travelMinutes}p)!`);
  }

  ensureValidSelections();
  saveState();
  resetHubForm();
  renderAdminDashboard();
  renderCustomerView();
}

function toggleHubActive(hubId) {
  const hub = state.hubs.find(h => h.id === hubId);
  if (!hub) return;
  if (hub.active !== false && state.hubs.filter(h => h.active !== false).length <= 1) {
    showToast('Cần giữ lại ít nhất 1 địa điểm nhận hàng đang mở!');
    return;
  }
  hub.active = hub.active === false;
  ensureValidSelections();
  saveState();
  renderAdminDashboard();
  renderCustomerView();
}

function deleteHub(hubId) {
  if (state.hubs.length <= 1) {
    showToast('Không thể xóa hết địa điểm nhận hàng!');
    return;
  }
  state.hubs = state.hubs.filter(h => h.id !== hubId);
  ensureValidSelections();
  saveState();
  resetHubForm();
  renderAdminDashboard();
  renderCustomerView();
  showToast('Đã xóa địa điểm nhận hàng');
}

/* ==========================================================================
   ADMIN TAB 7: KHO DỮ LIỆU LỊCH SỬ (DATA WAREHOUSE & CSV EXPORT)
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
        <div class="kpi-value" style="font-size:1.28rem;">${filtered.length} đơn</div>
        <div class="kpi-sub">Tổng toàn kho: ${allArchived.length} đơn cũ</div>
      </div>
      <div class="archive-stat-box">
        <div class="kpi-label">Tổng suất ăn đã phục vụ</div>
        <div class="kpi-value" style="font-size:1.28rem;">${totalPortions} suất</div>
        <div class="kpi-sub">Dữ liệu thực tế để dự báo nhập sỉ</div>
      </div>
      <div class="archive-stat-box">
        <div class="kpi-label">Tổng doanh thu lưu kho</div>
        <div class="kpi-value" style="font-size:1.28rem; color:var(--orange-600);">${formatVND(totalRevenue)}</div>
        <div class="kpi-sub">Đã đối soát cuối ngày</div>
      </div>
      <div class="archive-stat-box">
        <div class="kpi-label">Món bán chạy nhất</div>
        <div style="font-weight:800; font-size:0.86rem; color:var(--green-900); margin-top:0.2rem;">🏆 ${topDishText}</div>
        <div style="font-size:0.73rem; color:var(--text-secondary); margin-top:0.2rem;">📍 Đông nhất: ${topHubText}</div>
      </div>
    `;
  }

  // Nhóm tổng kết theo từng ngày trong Kho Lịch Sử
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

    breakdownEl.innerHTML = datesSorted.length === 0
      ? ''
      : `
        <div style="font-size:0.79rem; font-weight:700; color:var(--text-secondary); margin-bottom:0.45rem;">
          📆 Bấm chọn nhanh từng ngày đã lưu kho:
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
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:var(--text-muted); padding:1.5rem;">Không có đơn lưu trữ nào trong khoảng ngày này.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(order => {
    const shift = getShiftById(order.shiftId);
    const hub = getHubById(order.hubId);
    const itemsDesc = order.items.map(i => `${getDishById(i.dishId)?.name || 'Món'} (x${i.quantity})`).join(', ');
    const total = order.items.reduce((s, i) => s + i.price * i.quantity, 0);

    return `
      <tr>
        <td><strong style="font-family:var(--font-mono); color:var(--green-800);">${formatDateVN(order.serviceDate)}</strong></td>
        <td><strong>${order.id}</strong><br/><span style="font-size:0.72rem; color:var(--text-muted);">Đặt ${order.orderTime}</span></td>
        <td><strong>${order.customerName}</strong><br/><span style="font-size:0.74rem; color:var(--text-secondary);">📞 ${order.customerPhone}</span></td>
        <td><span class="badge badge-green">${shift.shortName}</span></td>
        <td><strong>${hub.name}</strong></td>
        <td>${itemsDesc}</td>
        <td>${getFulfillmentBadgeHtml(order.fulfillmentStatus)}</td>
        <td><strong style="color:var(--orange-600); font-family:var(--font-mono);">${formatVND(total)}</strong></td>
      </tr>
    `;
  }).join('');
}

function exportArchiveCSV() {
  const rows = getFilteredArchivedOrders();
  if (rows.length === 0) {
    showToast('Chưa có dữ liệu lịch sử trong khoảng lọc để xuất file!');
    return;
  }

  const headers = ['Ngay_Phuc_Vu', 'Ma_Don', 'Gio_Dat', 'Khach_Hang', 'So_Dien_Thoai', 'Ca_Nhan', 'Dia_Diem_Giao', 'Chi_Tiet_Mon', 'So_Suat', 'Tong_Tien_VND', 'Thanh_Toan'];
  const csvLines = [headers.join(',')];

  rows.forEach(o => {
    const shift = getShiftById(o.shiftId);
    const hub = getHubById(o.hubId);
    const itemsText = o.items.map(i => `${getDishById(i.dishId)?.name || i.dishId} x${i.quantity}`).join('; ');
    const portions = o.items.reduce((s, i) => s + i.quantity, 0);
    const total = o.items.reduce((s, i) => s + i.price * i.quantity, 0);

    const cols = [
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
    ];
    csvLines.push(cols.join(','));
  });

  const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Kho_Lich_Su_Bep_Xanh_${state.simulatedDate}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast(`Đã xuất file Excel (CSV) gồm ${rows.length} đơn lịch sử!`);
}

/* ==========================================================================
   KHỞI TẠO & KHÔI PHỤC DỮ LIỆU MẪU
   ========================================================================== */
function handleCustomerShiftChange(newShiftId) {
  state.selectedShiftId = newShiftId;
  saveState(true);
  renderCustomerView();
}

function handleCustomerHubChange(newHubId) {
  state.selectedHubId = newHubId;
  saveState(true);
  renderCustomerView();
}

function resetDemoData() {
  localStorage.removeItem(STORAGE_KEY);
  state = buildInitialState();
  cart = [{ dishId: 'DISH_01', quantity: 1 }];
  hubSearchQueries = {};
  syncNavbarDateTimeInputs();
  resetDishForm();
  resetShiftForm();
  resetHubForm();
  renderCustomerView();
  renderAdminDashboard();
  showToast('Đã khôi phục dữ liệu mẫu gốc (Đơn hôm nay + Kho Lịch Sử 2 ngày trước)!');
}

window.addEventListener('DOMContentLoaded', () => {
  ensureValidSelections();
  syncNavbarDateTimeInputs();
  updateCloudBadgeUI();
  resetDishForm();
  resetShiftForm();
  resetHubForm();
  renderCustomerView();
  renderAdminDashboard();
  if (state.cloudApiUrl) {
    syncFromCloudNow(true);
  }
});
