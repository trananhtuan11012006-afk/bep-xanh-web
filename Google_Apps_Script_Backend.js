/**
 * ============================================================================
 * BẾP XANH - BACKEND ĐÁM MÂY HIỆU NĂNG CAO TRÊN GOOGLE SHEETS (v2.0)
 * ============================================================================
 * CẢI TIẾN CHỊU TẢI (3 TỐI ƯU CỐT LÕI):
 * 1. Khóa xếp hàng LockService: Nhiều sinh viên bấm đặt cùng 1 giây KHÔNG bao giờ ghi đè mất đơn.
 * 2. Lưu mỗi đơn hàng thành 1 dòng riêng trong sheet BepXanh_Orders_DB + nối đơn trực tiếp (APPEND_ORDER):
 *    -> Thoát hoàn toàn giới hạn 50.000 ký tự/ô (lưu được hàng chục nghìn đơn).
 * 3. Ghi hàng loạt bằng setValues() thay vì vòng lặp appendRow() -> Nhanh hơn 20–30 lần.
 *
 * HƯỚNG DẪN CẬP NHẬT (1 PHÚT):
 * 1. Mở file Google Sheets "Bếp Xanh Database" -> Tiện ích mở rộng (Extensions) -> Apps Script.
 * 2. Xóa code cũ trong Code.gs và DÁN TOÀN BỘ nội dung file này vào -> Bấm Lưu (Ctrl+S).
 * 3. Bấm "Triển khai" (Deploy) -> "Quản lý các bản triển khai" (Manage deployments)
 *    -> Bấm biểu tượng bút chì (Chỉnh sửa) -> Mục Phiên bản chọn "Phiên bản mới" (New version) -> Bấm "Triển khai" (Deploy).
 *    (Giữ nguyên URL cũ, không cần dán lại link trên web!)
 */

const SHEET_CONFIG = 'BepXanh_Config_State';
const SHEET_ORDERS_DB = 'BepXanh_Orders_DB';
const SHEET_ORDERS_LOG = 'Danh_Sach_Don_Hang';
const SHEET_LEGACY_STATE = 'BepXanh_Cloud_State';
const CHUNK_SIZE = 45000; // An toàn dưới ngưỡng 50.000 ký tự/ô của Google Sheets

const ORDERS_DB_HEADERS = [
  'id',
  'serviceDate',
  'orderTime',
  'customerName',
  'customerPhone',
  'shiftId',
  'hubId',
  'itemsJson',
  'deliveryStatus',
  'paymentMethod'
];

const ORDERS_LOG_HEADERS = [
  'Ngày Phục Vụ',
  'Mã Đơn',
  'Giờ Đặt',
  'Họ Tên Khách Hàng',
  'Số Điện Thoại',
  'Ca Ăn',
  'Điểm Nhận Hàng',
  'Chi Tiết Món Ăn',
  'Tổng Thanh Toán (VNĐ)',
  'Trạng Thái Kiểm Soát',
  'Hình Thức Thanh Toán'
];

function doGet(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const configSheet = ss.getSheetByName(SHEET_CONFIG);
    const ordersSheet = ss.getSheetByName(SHEET_ORDERS_DB);

    // Tự động đọc tương thích ngược nếu người dùng mới nâng cấp từ bản v1 (BepXanh_Cloud_State)
    if (!configSheet && !ordersSheet) {
      const legacySheet = ss.getSheetByName(SHEET_LEGACY_STATE);
      if (!legacySheet) {
        return jsonResponse({ status: 'EMPTY', message: 'Chưa có dữ liệu khởi tạo trên Sheet.' });
      }
      const rawLegacy = legacySheet.getRange('A1').getValue();
      if (!rawLegacy) {
        return jsonResponse({ status: 'EMPTY', message: 'Ô dữ liệu trống.' });
      }
      return jsonResponse({
        status: 'OK',
        updatedAt: legacySheet.getRange('B1').getValue(),
        data: JSON.parse(rawLegacy)
      });
    }

    const configData = readChunkedConfig(configSheet);
    const orders = readOrdersFromDb(ordersSheet);
    const updatedAt = configSheet ? configSheet.getRange('B1').getValue() : '';

    return jsonResponse({
      status: 'OK',
      updatedAt: updatedAt,
      data: {
        dishes: configData.dishes || [],
        shifts: configData.shifts || [],
        hubs: configData.hubs || [],
        orders: orders
      }
    });
  } catch (err) {
    return jsonResponse({ status: 'ERROR', message: err.toString() });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    // Chờ tối đa 15 giây để xếp hàng tuần tự khi nhiều khách bấm đặt cùng 1 khoảnh khắc
    lock.waitLock(15000);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const payload = JSON.parse(e.postData.contents || '{}');
    const action = payload.action || 'SYNC_STATE';
    const nowStr = Utilities.formatDate(new Date(), 'GMT+7', 'yyyy-MM-dd HH:mm:ss');

    if (action === 'APPEND_ORDER' && payload.order) {
      handleAppendOrder(ss, payload.order, payload.dishes || [], nowStr);
      return jsonResponse({ status: 'OK', action: 'APPEND_ORDER', updatedAt: nowStr });
    }

    if (action === 'UPDATE_ORDER_STATUS' && Array.isArray(payload.orderIds)) {
      handleUpdateOrderStatus(ss, payload.orderIds, payload.deliveryStatus || 'DELIVERED', nowStr);
      return jsonResponse({ status: 'OK', action: 'UPDATE_ORDER_STATUS', updatedAt: nowStr });
    }

    // Mặc định: SYNC_STATE (lưu Cấu hình thực đơn/ca/điểm giao + đồng bộ danh sách đơn theo lô)
    const data = payload.data || {};
    writeChunkedConfig(ss, {
      dishes: data.dishes || [],
      shifts: data.shifts || [],
      hubs: data.hubs || []
    }, nowStr);

    if (Array.isArray(data.orders)) {
      writeOrdersBatchToDb(ss, data.orders);
      writeOrdersBatchToLog(ss, data.orders, data.dishes || []);
    }

    return jsonResponse({ status: 'OK', action: 'SYNC_STATE', updatedAt: nowStr });
  } catch (err) {
    return jsonResponse({ status: 'ERROR', message: err.toString() });
  } finally {
    try {
      lock.releaseLock();
    } catch (ignore) {}
  }
}

/* ============================================================================
   XỬ LÝ NỐI ĐƠN NHANH & AN TOÀN ĐA THIẾT BỊ (APPEND_ORDER)
   ============================================================================ */
function handleAppendOrder(ss, order, dishesFromClient, nowStr) {
  const ordersSheet = ensureSheetWithHeaders(ss, SHEET_ORDERS_DB, ORDERS_DB_HEADERS);

  // Kiểm tra chống trùng mã đơn
  const lastRow = ordersSheet.getLastRow();
  if (lastRow > 1) {
    const existingIds = ordersSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < existingIds.length; i++) {
      if (String(existingIds[i][0]) === String(order.id)) {
        return; // Đã tồn tại, không ghi lặp
      }
    }
  }

  ordersSheet.appendRow([
    String(order.id || ''),
    String(order.serviceDate || ''),
    String(order.orderTime || order.createdAt || ''),
    String(order.customerName || ''),
    String(order.customerPhone || ''),
    String(order.shiftId || ''),
    String(order.hubId || ''),
    JSON.stringify(order.items || []),
    String(order.deliveryStatus || 'PENDING'),
    String(order.paymentMethod || '')
  ]);

  // Cập nhật timestamp ở sheet Config để đồng bộ nhận biết ngay
  const configSheet = ss.getSheetByName(SHEET_CONFIG);
  if (configSheet) {
    configSheet.getRange('B1').setValue(nowStr);
  }

  // Ghi thêm 1 dòng rõ ràng vào sheet Danh_Sach_Don_Hang (chỉ 1 lệnh appendRow, cực nhanh ~100ms)
  const logSheet = ensureSheetWithHeaders(ss, SHEET_ORDERS_LOG, ORDERS_LOG_HEADERS);
  const dishMap = buildDishMap(dishesFromClient, configSheet);
  logSheet.appendRow(formatOrderLogRow(order, dishMap));
}

/* ============================================================================
   CẬP NHẬT TRẠNG THÁI GIAO HÀNG NHANH (UPDATE_ORDER_STATUS)
   ============================================================================ */
function handleUpdateOrderStatus(ss, orderIds, newStatus, nowStr) {
  const idSet = {};
  orderIds.forEach(id => { idSet[String(id)] = true; });
  const statusLabel = newStatus === 'DELIVERED' ? 'Đã giao thành công' : 'Chưa giao';

  const ordersSheet = ss.getSheetByName(SHEET_ORDERS_DB);
  if (ordersSheet && ordersSheet.getLastRow() > 1) {
    const numRows = ordersSheet.getLastRow() - 1;
    const range = ordersSheet.getRange(2, 1, numRows, ORDERS_DB_HEADERS.length);
    const values = range.getValues();
    let changed = false;
    for (let i = 0; i < values.length; i++) {
      if (idSet[String(values[i][0])]) {
        values[i][8] = newStatus; // Cột deliveryStatus (index 8)
        changed = true;
      }
    }
    if (changed) {
      range.setValues(values);
    }
  }

  const logSheet = ss.getSheetByName(SHEET_ORDERS_LOG);
  if (logSheet && logSheet.getLastRow() > 1) {
    const numRows = logSheet.getLastRow() - 1;
    const range = logSheet.getRange(2, 1, numRows, ORDERS_LOG_HEADERS.length);
    const values = range.getValues();
    let changed = false;
    for (let i = 0; i < values.length; i++) {
      if (idSet[String(values[i][1])]) { // Cột Mã Đơn (index 1)
        values[i][9] = statusLabel;      // Cột Trạng Thái Kiểm Soát (index 9)
        changed = true;
      }
    }
    if (changed) {
      range.setValues(values);
    }
  }

  const configSheet = ss.getSheetByName(SHEET_CONFIG);
  if (configSheet) {
    configSheet.getRange('B1').setValue(nowStr);
  }
}

/* ============================================================================
   ĐỌC / GHI THEO LÔ (BATCH) & CHIA NHỎ CẤU HÌNH TRÁNH TRÀN 50.000 KÝ TỰ/Ô
   ============================================================================ */
function writeChunkedConfig(ss, configObj, nowStr) {
  let sheet = ss.getSheetByName(SHEET_CONFIG);
  if (!sheet) sheet = ss.insertSheet(SHEET_CONFIG);

  const raw = JSON.stringify(configObj);
  const chunks = [];
  for (let i = 0; i < raw.length; i += CHUNK_SIZE) {
    chunks.push([raw.substring(i, i + CHUNK_SIZE)]);
  }
  if (chunks.length === 0) chunks.push(['{}']);

  sheet.clearContents();
  sheet.getRange(1, 1, chunks.length, 1).setValues(chunks);
  sheet.getRange('B1').setValue(nowStr);
  sheet.getRange('C1').setValue(chunks.length);
}

function readChunkedConfig(configSheet) {
  if (!configSheet) return {};
  const lastRow = configSheet.getLastRow();
  if (lastRow < 1) return {};
  const chunkValues = configSheet.getRange(1, 1, lastRow, 1).getValues();
  const joined = chunkValues.map(r => r[0] || '').join('');
  if (!joined) return {};
  try {
    return JSON.parse(joined);
  } catch (e) {
    return {};
  }
}

function readOrdersFromDb(ordersSheet) {
  if (!ordersSheet || ordersSheet.getLastRow() <= 1) return [];
  const numRows = ordersSheet.getLastRow() - 1;
  const rows = ordersSheet.getRange(2, 1, numRows, ORDERS_DB_HEADERS.length).getDisplayValues();
  const orders = [];
  // Đọc từ dưới lên trên để đơn mới nhất luôn đứng đầu danh sách
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (!r[0]) continue;
    let items = [];
    try {
      items = JSON.parse(r[7] || '[]');
    } catch (e) {
      items = [];
    }
    orders.push({
      id: String(r[0]),
      serviceDate: String(r[1] || '').replace(/^'/, ''),
      orderTime: String(r[2] || '').replace(/^'/, ''),
      customerName: String(r[3] || ''),
      customerPhone: String(r[4] || '').replace(/^'/, ''),
      shiftId: String(r[5] || ''),
      hubId: String(r[6] || ''),
      items: items,
      deliveryStatus: String(r[8] || 'PENDING'),
      paymentMethod: String(r[9] || '')
    });
  }
  return orders;
}

function writeOrdersBatchToDb(ss, orders) {
  const sheet = ensureSheetWithHeaders(ss, SHEET_ORDERS_DB, ORDERS_DB_HEADERS);
  sheet.clearContents();

  // Lưu theo thứ tự thời gian (cũ -> mới) để khi appendRow đơn mới luôn nằm ở cuối
  const orderedOldToNew = orders.slice().reverse();
  const rows = [ORDERS_DB_HEADERS];
  orderedOldToNew.forEach(o => {
    rows.push([
      String(o.id || ''),
      String(o.serviceDate || ''),
      String(o.orderTime || o.createdAt || ''),
      String(o.customerName || ''),
      String(o.customerPhone || ''),
      String(o.shiftId || ''),
      String(o.hubId || ''),
      JSON.stringify(o.items || []),
      String(o.deliveryStatus || 'PENDING'),
      String(o.paymentMethod || '')
    ]);
  });

  sheet.getRange(1, 1, rows.length, ORDERS_DB_HEADERS.length).setValues(rows);
}

function writeOrdersBatchToLog(ss, orders, dishes) {
  const sheet = ensureSheetWithHeaders(ss, SHEET_ORDERS_LOG, ORDERS_LOG_HEADERS);
  sheet.clearContents();

  const dishMap = {};
  (dishes || []).forEach(d => { dishMap[d.id] = d.name; });

  const orderedOldToNew = orders.slice().reverse();
  const rows = [ORDERS_LOG_HEADERS];
  orderedOldToNew.forEach(o => {
    rows.push(formatOrderLogRow(o, dishMap));
  });

  sheet.getRange(1, 1, rows.length, ORDERS_LOG_HEADERS.length).setValues(rows);
}

function formatOrderLogRow(o, dishMap) {
  const itemsText = (o.items || [])
    .map(i => (dishMap[i.dishId] || i.dishId) + ' (x' + i.quantity + ')')
    .join(', ');
  const total = (o.items || []).reduce((sum, i) => sum + (Number(i.price) * Number(i.quantity)), 0);
  return [
    String(o.serviceDate || ''),
    String(o.id || ''),
    String(o.orderTime || o.createdAt || ''),
    String(o.customerName || ''),
    String(o.customerPhone || ''),
    String(o.shiftId || ''),
    String(o.hubId || ''),
    itemsText,
    total,
    o.deliveryStatus === 'DELIVERED' ? 'Đã giao thành công' : 'Chưa giao',
    String(o.paymentMethod || '')
  ];
}

function buildDishMap(dishesFromClient, configSheet) {
  const map = {};
  if (Array.isArray(dishesFromClient) && dishesFromClient.length > 0) {
    dishesFromClient.forEach(d => { map[d.id] = d.name; });
    return map;
  }
  const cfg = readChunkedConfig(configSheet);
  (cfg.dishes || []).forEach(d => { map[d.id] = d.name; });
  return map;
}

function ensureSheetWithHeaders(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  return sheet;
}

function normalizeDateCell(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'GMT+7', 'yyyy-MM-dd');
  }
  return String(val || '');
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
