import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Linking, NativeModules, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { api } from "../src/services/api";
import { getAuthToken } from "../src/services/auth";
import MobileRoleMenu from "../src/components/MobileRoleMenu";
import PatientSidebar from "../src/components/PatientSidebar";

type Product = { id: string; name: string; category: string; price: number };
type OrderItem = { product_id: string; name: string; unit_price: number; quantity: number; line_total: number };
type Order = { id: number; status: string; delivery_address: string; subtotal: number; delivery_charge: number; payment_method: "UPI" | "CASH_ON_DELIVERY"; payment_status: string; total_amount: number; amount_due: number; created_at: string; items: OrderItem[]; delivery_person_name?: string | null };
type OrderPage = { items: Order[]; total: number; page: number; page_size: number };
type PaymentMethod = "UPI" | "CASH_ON_DELIVERY";
type PaymentSettings = { clinic_name: string; upi_id: string | null; configured: boolean };
type NativeUpiChooser = { openChooser: (uri: string) => Promise<boolean> };

const money = (amount: number) => `₹${amount.toFixed(2)}`;
const DELIVERY_CHARGE = 70;
const ORDERS_PAGE_SIZE = 5;
const ORDER_STAGES = ["PLACED", "CONFIRMED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const statusLabel = (status: string) => status.toLowerCase().replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const isUpiPayment = (value: string) => value === "UPI";
const nativeUpiChooser = NativeModules.UpiChooser as NativeUpiChooser | undefined;
const paymentLabel = (order: Order) => order.payment_method === "CASH_ON_DELIVERY" && order.payment_status !== "PAID"
  ? "Cash on delivery · due on delivery"
  : `${isUpiPayment(order.payment_method) ? "UPI" : "Cash on delivery"} · ${statusLabel(order.payment_status)}`;

export default function OrdersPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersPage, setOrdersPage] = useState(1);
  const [totalOrders, setTotalOrders] = useState(0);
  const [upiSettings, setUpiSettings] = useState<PaymentSettings | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [address, setAddress] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH_ON_DELIVERY");
  const [loading, setLoading] = useState(true);
  const [refreshingOrders, setRefreshingOrders] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [startingPaymentOrderId, setStartingPaymentOrderId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const token = await getAuthToken();
      if (!token) { router.replace("/"); return; }
      api.defaults.headers.common.Authorization = `Bearer ${token}`;
      const [catalog, history, paymentSettings] = await Promise.all([
        api.get<Product[]>("/api/v1/orders/catalog"),
        api.get<OrderPage>("/api/v1/orders", { params: { page: 1, page_size: ORDERS_PAGE_SIZE } }),
        api.get<PaymentSettings>("/api/v1/orders/payment-settings"),
      ]);
      setProducts(catalog.data); setOrders(history.data.items);
      setOrdersPage(history.data.page); setTotalOrders(history.data.total);
      setUpiSettings(paymentSettings.data);
      setLastUpdated(new Date());
    } catch (e: any) {
      if (e?.response?.status === 401) router.replace("/");
      else setError(e?.response?.data?.detail || "Could not load the order catalog.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const refreshOrders = useCallback(async (showLoading = false, page = ordersPage) => {
    if (showLoading) setRefreshingOrders(true);
    try {
      const token = await getAuthToken();
      if (!token) return;
      api.defaults.headers.common.Authorization = `Bearer ${token}`;
      const response = await api.get<OrderPage>("/api/v1/orders", {
        params: { page, page_size: ORDERS_PAGE_SIZE },
      });
      setOrders(response.data.items); setOrdersPage(response.data.page);
      setTotalOrders(response.data.total); setLastUpdated(new Date());
    } catch {
      // Keep the last known order status visible if a background refresh fails.
    } finally {
      if (showLoading) setRefreshingOrders(false);
    }
  }, [ordersPage]);

  useEffect(() => {
    const timer = setInterval(() => { void refreshOrders(); }, 15000);
    return () => clearInterval(timer);
  }, [refreshOrders]);

  const selected = useMemo(() => products.filter((item) => (quantities[item.id] || 0) > 0), [products, quantities]);
  const subtotal = selected.reduce((sum, item) => sum + item.price * quantities[item.id], 0);
  const deliveryCharge = selected.length ? DELIVERY_CHARGE : 0;
  const total = subtotal + deliveryCharge;

  function changeQuantity(id: string, amount: number) {
    setQuantities((current) => {
      const next = Math.max(0, Math.min(99, (current[id] || 0) + amount));
      return { ...current, [id]: next };
    });
  }

  async function placeOrder() {
    setError(""); setNotice("");
    if (!selected.length) { setError("Choose at least one item."); return; }
    if (address.trim().length < 10) { setError("Enter a complete delivery address."); return; }
    setSubmitting(true);
    try {
      const response = await api.post<Order>("/api/v1/orders", {
        items: selected.map((item) => ({ product_id: item.id, quantity: quantities[item.id] })),
        delivery_address: address.trim(),
        payment_method: paymentMethod,
      });
      setOrders((current) => (ordersPage === 1 ? [response.data, ...current].slice(0, ORDERS_PAGE_SIZE) : [response.data]));
      setTotalOrders((current) => current + 1);
      setOrdersPage(1);
      void refreshOrders(false, 1);
      setQuantities({});
      if (paymentMethod === "UPI") {
        await startUpiPayment(response.data);
      } else {
        setNotice(`Order #${response.data.id} placed. Pay ${money(response.data.total_amount)} in cash on delivery.`);
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Could not place your order.");
    } finally { setSubmitting(false); }
  }

  async function startUpiPayment(order: Order) {
    if (!upiSettings?.configured || !upiSettings.upi_id) {
      setError("UPI is not set up by this clinic yet. Choose cash on delivery or contact the clinic.");
      return;
    }
    setStartingPaymentOrderId(order.id); setError(""); setNotice("");
    try {
      const paymentDetails = [
        ["pa", upiSettings.upi_id],
        ["pn", upiSettings.clinic_name],
        ["am", order.amount_due.toFixed(2)],
        ["cu", "INR"],
        ["tn", `Medicine order #${order.id}`],
        ["tr", `MEDAPP-${order.id}`],
      ].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&");
      const paymentUri = `upi://pay?${paymentDetails}`;
      if (Platform.OS === "android" && nativeUpiChooser?.openChooser) {
        await nativeUpiChooser.openChooser(paymentUri);
      } else {
        await Linking.openURL(paymentUri);
      }
      setNotice(`Choose a UPI app to pay for order #${order.id}. Payment stays pending until the clinic confirms receipt.`);
    } catch (e: any) {
      setError(`Order #${order.id} is placed, but no UPI app could be opened. You can pay ${money(order.amount_due)} to ${upiSettings.upi_id} using any UPI app; the clinic must confirm receipt.`);
    } finally { setStartingPaymentOrderId(null); }
  }

  return <View style={s.page}>
    <PatientSidebar userName="Patient" activeItem="Order medicines" items={[
      { label: "My health dashboard", onPress: () => router.replace("/dashboard") },
      { label: "Order medicines", onPress: () => undefined },
    ]} />
    <ScrollView style={{ flex: 1 }} contentContainerStyle={s.content} nestedScrollEnabled showsVerticalScrollIndicator>
      <View style={s.top}><View style={s.topNav}><Pressable onPress={() => router.back()} style={s.back}><Text style={s.backText}>‹  Dashboard</Text></Pressable><MobileRoleMenu roleLabel="Patient" items={[{ label: "My health dashboard", onPress: () => router.replace("/dashboard") }]} /></View><View style={s.heading}><Text style={s.kicker}>PATIENT STORE</Text><Text style={s.title}>Medicines & care items</Text><Text style={s.sub}>Select items and quantities, then add your delivery address.</Text></View></View>
      {error ? <Text style={s.error}>{String(error)}</Text> : null}
      {notice ? <Text style={s.success}>{notice}</Text> : null}
      {loading ? <View style={s.loading}><ActivityIndicator color="#147D72" /><Text style={s.sub}>Loading products…</Text></View> : <>
        <View style={s.panel}>
          <View style={s.panelHeader}><View><Text style={s.panelTitle}>Available items</Text><Text style={s.sub}>Prices shown in Indian rupees · sample catalog</Text></View><Text style={s.count}>{selected.reduce((sum, item) => sum + quantities[item.id], 0)} selected</Text></View>
          {products.map((item) => <View key={item.id} style={s.productRow}>
            <View style={s.productInfo}><Text style={s.category}>{item.category.toUpperCase()}</Text><Text style={s.productName}>{item.name}</Text><Text style={s.price}>{money(item.price)} <Text style={s.each}>each</Text></Text></View>
            <View style={s.quantity}><Pressable accessibilityLabel={`Remove one ${item.name}`} onPress={() => changeQuantity(item.id, -1)} style={s.quantityButton}><Text style={s.quantityButtonText}>−</Text></Pressable><Text style={s.quantityValue}>{quantities[item.id] || 0}</Text><Pressable accessibilityLabel={`Add one ${item.name}`} onPress={() => changeQuantity(item.id, 1)} style={[s.quantityButton, s.addButton]}><Text style={[s.quantityButtonText, s.addText]}>＋</Text></Pressable></View>
          </View>)}
          <Text style={s.catalogNote}>Medicines are for general retail only. Follow the product label and consult a clinician or pharmacist if you are unsure whether an item is suitable.</Text>
        </View>

        <View style={s.panel}>
          <Text style={s.panelTitle}>Delivery address</Text>
          <Text style={s.sub}>Enter house or building, street, area, city, state, and PIN code.</Text>
          <TextInput value={address} onChangeText={setAddress} multiline numberOfLines={4} textAlignVertical="top" placeholder="Flat / house, street, area, city, state, PIN code" placeholderTextColor="#91A2A1" style={s.address} />
          <View style={s.costBreakdown}><View style={s.costRow}><Text style={s.costLabel}>Items subtotal</Text><Text style={s.costAmount}>{money(subtotal)}</Text></View><View style={s.costRow}><Text style={s.costLabel}>Delivery charge</Text><Text style={s.costAmount}>{money(deliveryCharge)}</Text></View><View style={[s.costRow, s.grandTotal]}><Text style={s.totalLabel}>Order total</Text><Text style={s.total}>{money(total)}</Text></View></View>
          <Text style={s.costLabel}>Payment method</Text>
          <View style={paymentStyles.paymentChoices}>
            <Pressable disabled={!upiSettings?.configured} onPress={() => setPaymentMethod("UPI")} style={[paymentStyles.paymentChoice, paymentMethod === "UPI" && paymentStyles.paymentChoiceSelected, !upiSettings?.configured && s.disabled]}><Text style={[paymentStyles.paymentChoiceTitle, paymentMethod === "UPI" && paymentStyles.paymentChoiceTitleSelected]}>UPI · Any app</Text><Text style={paymentStyles.paymentChoiceSub}>{upiSettings?.configured ? "Use your preferred UPI app" : "Not set up by this clinic"}</Text></Pressable>
            <Pressable onPress={() => setPaymentMethod("CASH_ON_DELIVERY")} style={[paymentStyles.paymentChoice, paymentMethod === "CASH_ON_DELIVERY" && paymentStyles.paymentChoiceSelected]}><Text style={[paymentStyles.paymentChoiceTitle, paymentMethod === "CASH_ON_DELIVERY" && paymentStyles.paymentChoiceTitleSelected]}>Cash on delivery</Text><Text style={paymentStyles.paymentChoiceSub}>Pay when your order arrives</Text></Pressable>
          </View>
          <Text style={s.sub}>UPI payment is confirmed manually by the clinic after receipt.</Text>
          <View style={s.totalRow}><View><Text style={s.sub}>Flat delivery charge: ₹70 per order.</Text></View><Pressable onPress={() => void placeOrder()} disabled={submitting || startingPaymentOrderId !== null || loading || (paymentMethod === "UPI" && !upiSettings?.configured)} style={[s.placeButton, (submitting || startingPaymentOrderId !== null || loading || (paymentMethod === "UPI" && !upiSettings?.configured)) && s.disabled]}><Text style={s.placeText}>{submitting ? "Placing order…" : paymentMethod === "UPI" ? "Place order & pay with UPI" : "Place cash-on-delivery order"}</Text></Pressable></View>
        </View>

        <View style={s.panel}>
          <View style={s.orderHistoryHeader}>
            <View>
              <Text style={s.panelTitle}>Your orders</Text>
              <Text style={s.sub}>Status refreshes automatically every 15 seconds.</Text>
            </View>
            <Pressable disabled={refreshingOrders} onPress={() => void refreshOrders(true)} style={[s.refreshButton, refreshingOrders && s.disabled]}>
              <Text style={s.refreshText}>{refreshingOrders ? "Refreshing…" : "↻ Refresh"}</Text>
            </Pressable>
          </View>
          {lastUpdated ? <Text style={s.updatedText}>Updated {lastUpdated.toLocaleTimeString()}</Text> : null}
          {orders.length ? orders.map((order) => (
            <View key={order.id} style={s.orderCard}>
              <View style={s.orderTop}>
                <Text style={s.orderTitle}>Order #{order.id}</Text>
                <Text style={[s.orderStatus, order.status === "CANCELLED" && s.cancelledStatus]}>{statusLabel(order.status)}</Text>
              </View>
              <Text style={s.orderDate}>{new Date(order.created_at).toLocaleString()}</Text>
              {order.status === "CANCELLED" ? <Text style={s.cancelledMessage}>This order was cancelled.</Text> : (
                <View style={s.tracking}>
                  {ORDER_STAGES.map((stage, index) => {
                    const current = ORDER_STAGES.indexOf(order.status);
                    const done = current >= index;
                    return (
                      <View key={stage} style={s.trackStep}>
                        <View style={[s.trackDot, done && s.trackDotDone]}>
                          <Text style={[s.trackCheck, done && s.trackCheckDone]}>{current > index ? "✓" : index + 1}</Text>
                        </View>
                        <Text style={[s.trackLabel, index === current && s.trackLabelCurrent]}>{statusLabel(stage)}</Text>
                      </View>
                    );
                  })}
                </View>
              )}
              {order.items.map((item, index) => <Text key={`${order.id}-${index}`} style={s.orderLine}>{item.name} × {item.quantity} · {money(item.line_total)}</Text>)}
              <Text style={s.orderAddress}>Deliver to: {order.delivery_address}</Text>
              <Text style={s.orderAddress}>Delivery person: {order.delivery_person_name || "Not assigned yet"}</Text>
              <Text style={s.orderAddress}>Delivery charge: {money(order.delivery_charge)}</Text>
              <Text style={s.orderAddress}>Payment: {paymentLabel(order)}</Text>
              <Text style={s.orderTotal}>Total {money(order.total_amount)}</Text>
              {isUpiPayment(order.payment_method) && order.payment_status !== "PAID" ? (
                <Pressable disabled={startingPaymentOrderId === order.id || !upiSettings?.configured} onPress={() => void startUpiPayment(order)} style={[s.locationButton, (startingPaymentOrderId === order.id || !upiSettings?.configured) && s.disabled]}>
                  <Text style={s.locationButtonText}>{startingPaymentOrderId === order.id ? "Opening UPI app…" : "Continue with UPI"}</Text>
                </Pressable>
              ) : null}
            </View>
          )) : <Text style={s.sub}>Your placed orders will appear here.</Text>}
          {totalOrders > ORDERS_PAGE_SIZE ? (
            <View style={paginationStyles.pagination}>
              <Pressable
                accessibilityRole="button"
                disabled={ordersPage <= 1 || refreshingOrders}
                onPress={() => void refreshOrders(true, ordersPage - 1)}
                style={[paginationStyles.pageButton, (ordersPage <= 1 || refreshingOrders) && s.disabled]}
              >
                <Text style={paginationStyles.pageButtonText}>‹ Previous</Text>
              </Pressable>
              <Text style={paginationStyles.pageLabel}>Page {ordersPage} of {Math.ceil(totalOrders / ORDERS_PAGE_SIZE)} · {totalOrders} orders</Text>
              <Pressable
                accessibilityRole="button"
                disabled={ordersPage >= Math.ceil(totalOrders / ORDERS_PAGE_SIZE) || refreshingOrders}
                onPress={() => void refreshOrders(true, ordersPage + 1)}
                style={[paginationStyles.pageButton, (ordersPage >= Math.ceil(totalOrders / ORDERS_PAGE_SIZE) || refreshingOrders) && s.disabled]}
              >
                <Text style={paginationStyles.pageButtonText}>Next ›</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </>}
    </ScrollView>
  </View>;
}

const s = StyleSheet.create({
  page: { flex: 1, flexDirection: "row", backgroundColor: "#F4F7F8" }, content: { width: "100%", maxWidth: 900, alignSelf: "center", padding: 20, gap: 14 }, top: { gap: 16 }, topNav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, back: { alignSelf: "flex-start", paddingVertical: 7, paddingHorizontal: 11, backgroundColor: "white", borderRadius: 8, borderWidth: 1, borderColor: "#DDE8E5" }, backText: { color: "#35615D", fontWeight: "700" }, heading: { gap: 4 }, kicker: { color: "#147D72", fontSize: 10, fontWeight: "900", letterSpacing: 1.4 }, title: { color: "#19363D", fontSize: 27, fontWeight: "900" }, sub: { color: "#748688", fontSize: 12, marginTop: 4 }, panel: { padding: 17, backgroundColor: "white", borderWidth: 1, borderColor: "#E5ECEA", borderRadius: 14 }, panelHeader: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }, panelTitle: { color: "#1D3B40", fontSize: 16, fontWeight: "900" }, count: { color: "#147D72", fontSize: 11, fontWeight: "800" }, productRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12, paddingVertical: 13, borderTopWidth: 1, borderColor: "#EEF2F1" }, productInfo: { flex: 1 }, category: { color: "#819391", fontSize: 9, fontWeight: "900", letterSpacing: 1 }, productName: { color: "#29464A", fontWeight: "800", fontSize: 13, marginTop: 4 }, price: { color: "#147D72", fontSize: 13, fontWeight: "900", marginTop: 5 }, each: { color: "#82918F", fontSize: 10, fontWeight: "500" }, quantity: { flexDirection: "row", alignItems: "center", gap: 9 }, quantityButton: { width: 32, height: 32, borderRadius: 9, borderWidth: 1, borderColor: "#DCE6E3", alignItems: "center", justifyContent: "center" }, addButton: { backgroundColor: "#147D72", borderColor: "#147D72" }, quantityButtonText: { color: "#42615E", fontSize: 20, lineHeight: 23 }, addText: { color: "white", fontSize: 16 }, quantityValue: { minWidth: 16, textAlign: "center", color: "#29464A", fontWeight: "800" }, catalogNote: { color: "#879593", fontSize: 10, lineHeight: 15, marginTop: 8 }, locationButton: { alignSelf: "flex-start", backgroundColor: "#E6F4EF", borderRadius: 8, paddingVertical: 9, paddingHorizontal: 12, marginTop: 12 }, locationButtonText: { color: "#147D72", fontSize: 11, fontWeight: "800" }, locationText: { color: "#376D66", fontSize: 11, marginTop: 8 }, address: { minHeight: 100, borderWidth: 1, borderColor: "#DCE5E3", borderRadius: 9, padding: 12, color: "#19363D", marginTop: 13, fontSize: 13 }, costBreakdown: { paddingTop: 12, gap: 7 }, costRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, costLabel: { color: "#748688", fontSize: 12 }, costAmount: { color: "#46615E", fontSize: 12, fontWeight: "700" }, grandTotal: { borderTopWidth: 1, borderColor: "#E7EEEB", paddingTop: 9, marginTop: 3 }, totalLabel: { color: "#19363D", fontSize: 15, fontWeight: "900" }, totalRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 11 }, total: { color: "#147D72", fontSize: 24, fontWeight: "900", marginTop: 2 }, placeButton: { backgroundColor: "#147D72", borderRadius: 9, paddingVertical: 12, paddingHorizontal: 17 }, placeText: { color: "white", fontWeight: "800", fontSize: 12 }, disabled: { opacity: 0.6 }, orderHistoryHeader: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }, refreshButton: { paddingVertical: 7, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: "#DDE8E5" }, refreshText: { color: "#35615D", fontSize: 10, fontWeight: "800" }, updatedText: { color: "#879593", fontSize: 9, marginTop: 7 }, tracking: { flexDirection: "row", justifyContent: "space-between", gap: 3, marginTop: 12, marginBottom: 3 }, trackStep: { flex: 1, alignItems: "center", gap: 5 }, trackDot: { width: 23, height: 23, borderRadius: 12, borderWidth: 1, borderColor: "#C9D5D2", backgroundColor: "white", alignItems: "center", justifyContent: "center" }, trackDotDone: { borderColor: "#147D72", backgroundColor: "#147D72" }, trackCheck: { color: "#849391", fontSize: 9, fontWeight: "800" }, trackCheckDone: { color: "white" }, trackLabel: { color: "#97A3A1", fontSize: 7, textAlign: "center" }, trackLabelCurrent: { color: "#147D72", fontWeight: "900" }, cancelledStatus: { color: "#9C3530", backgroundColor: "#FCE9E7" }, cancelledMessage: { color: "#9C3530", fontSize: 11, marginTop: 12 }, orderCard: { borderTopWidth: 1, borderColor: "#EEF2F1", marginTop: 12, paddingTop: 12 }, orderTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, orderTitle: { color: "#29464A", fontSize: 13, fontWeight: "900" }, orderStatus: { color: "#147D72", backgroundColor: "#E6F4EF", borderRadius: 12, overflow: "hidden", paddingHorizontal: 9, paddingVertical: 4, fontSize: 10, fontWeight: "800" }, orderDate: { color: "#849391", fontSize: 10, marginTop: 5 }, orderLine: { color: "#4A6360", fontSize: 11, marginTop: 6 }, orderAddress: { color: "#788A88", fontSize: 10, marginTop: 8 }, orderTotal: { color: "#147D72", fontSize: 12, fontWeight: "900", marginTop: 8 }, error: { color: "#A43932", backgroundColor: "#FCE9E7", padding: 10, borderRadius: 8, fontSize: 12 }, success: { color: "#28704C", backgroundColor: "#E1F4EB", padding: 10, borderRadius: 8, fontSize: 12 }, loading: { minHeight: 130, alignItems: "center", justifyContent: "center", gap: 8 },
});

const paymentStyles = StyleSheet.create({
  paymentChoices: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  paymentChoice: { flexGrow: 1, flexBasis: 180, borderWidth: 1, borderColor: "#DCE6E3", borderRadius: 9, padding: 11 },
  paymentChoiceSelected: { borderColor: "#147D72", backgroundColor: "#E6F4EF" },
  paymentChoiceTitle: { color: "#456164", fontSize: 11, fontWeight: "800" },
  paymentChoiceTitleSelected: { color: "#147D72" },
  paymentChoiceSub: { color: "#82918F", fontSize: 9, marginTop: 4 },
});

const paginationStyles = StyleSheet.create({
  pagination: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderColor: "#EEF2F1" },
  pageButton: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: "#DDE8E5" },
  pageButtonText: { color: "#35615D", fontSize: 10, fontWeight: "800" },
  pageLabel: { flexGrow: 1, color: "#748688", fontSize: 10, textAlign: "center" },
});
