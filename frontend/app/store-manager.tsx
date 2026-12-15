import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { api } from "../src/services/api";
import { clearAuthToken, getAuthToken } from "../src/services/auth";
import MobileRoleMenu from "../src/components/MobileRoleMenu";
import ProfilePhotoButton from "../src/components/ProfilePhotoButton";
import DeliveryOrderAssignments from "../src/components/DeliveryOrderAssignments";

type Product = { id: string; name: string; category: string; description: string; price: number; active: boolean };
type Order = { id: number; patient_name: string; patient_email: string; status: string; delivery_address: string; delivery_person_id: number | null; delivery_person_name: string | null; subtotal: number; delivery_charge: number; payment_method: string; payment_status: string; total_amount: number; paid_amount: number; amount_due: number; created_at: string; items: { name: string; quantity: number }[] };
type PaymentSettings = { clinic_name: string; upi_id: string | null; configured: boolean };
const transitions: Record<string, string[]> = { PLACED: ["CONFIRMED", "CANCELLED"], CONFIRMED: ["PREPARING", "CANCELLED"], PREPARING: ["OUT_FOR_DELIVERY", "CANCELLED"], OUT_FOR_DELIVERY: ["DELIVERED"], DELIVERED: [], CANCELLED: [] };
const money = (value: number) => `₹${Number(value || 0).toFixed(2)}`;
const label = (value: string) => value.toLowerCase().replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const isUpiPayment = (value: string) => value === "UPI";

export default function StoreManagerDashboard() {
  const { width } = useWindowDimensions();
  const compact = width < 900;
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [managerName, setManagerName] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Medicine");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [upiId, setUpiId] = useState("");
  const [catalogOffset, setCatalogOffset] = useState(0);
  const [paymentSettingsOffset, setPaymentSettingsOffset] = useState(0);
  const [ordersOffset, setOrdersOffset] = useState(0);
  const [activeSection, setActiveSection] = useState("overview");
  const scrollRef = useRef<ScrollView>(null);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const token = await getAuthToken();
      if (!token) { router.replace("/"); return; }
      api.defaults.headers.common.Authorization = `Bearer ${token}`;
      const me = await api.get("/api/v1/auth/me");
      if (me.data.role !== "STORE_MANAGER") {
        router.replace(me.data.role === "CLINIC_ADMIN" ? "/admin" : "/dashboard");
        return;
      }
      setManagerName(me.data.full_name || "Store manager");
      const [catalog, orderList, paymentSettings] = await Promise.all([
        api.get<Product[]>("/api/v1/orders/admin/products"),
        api.get<{ items: Order[] }>("/api/v1/orders/admin", { params: { page: 1, page_size: 50 } }),
        api.get<PaymentSettings>("/api/v1/orders/admin/payment-settings"),
      ]);
      setProducts(catalog.data);
      setOrders(orderList.data.items);
      setUpiId(paymentSettings.data.upi_id || "");
    } catch (e: any) {
      if (e?.response?.status === 401) router.replace("/");
      else setError(e?.response?.data?.detail || "Unable to load the patient store.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function addProduct() {
    const parsedPrice = Number(price);
    if (name.trim().length < 2 || category.trim().length < 2 || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setError("Enter an item name, category, and price greater than zero.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      await api.post("/api/v1/orders/admin/products", { name: name.trim(), category: category.trim(), description: description.trim(), price: parsedPrice });
      setName(""); setCategory("Medicine"); setDescription(""); setPrice("");
      setNotice("Item added to the patient store.");
      await load();
    } catch (e: any) { setError(e?.response?.data?.detail || "Unable to add this store item."); }
    finally { setBusy(false); }
  }

  async function saveUpiId() {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await api.put<PaymentSettings>("/api/v1/orders/admin/payment-settings", { upi_id: upiId.trim() });
      setUpiId(response.data.upi_id || "");
      setNotice("Clinic UPI ID saved. UPI payments must be confirmed after checking the clinic account.");
    } catch (e: any) { setError(e?.response?.data?.detail || "Unable to save the clinic UPI ID."); }
    finally { setBusy(false); }
  }

  async function recordOrderPayment(order: Order, method: "UPI" | "CASH") {
    setBusy(true); setError(""); setNotice("");
    try {
      await api.post(`/api/v1/orders/admin/${order.id}/payments`, { amount: order.amount_due, method });
      setNotice(`${label(method)} payment recorded for order #${order.id}.`);
      await load();
    } catch (e: any) { setError(e?.response?.data?.detail || "Unable to record this payment."); }
    finally { setBusy(false); }
  }

  async function updateOrder(order: Order, status: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      await api.patch(`/api/v1/orders/admin/${order.id}/status`, { status });
      setNotice(`Order #${order.id} updated to ${label(status)}.`);
      await load();
    } catch (e: any) { setError(e?.response?.data?.detail || "Unable to update this order."); }
    finally { setBusy(false); }
  }

  function navigateToSection(section: string, offset: number) {
    setActiveSection(section);
    scrollRef.current?.scrollTo({ y: offset, animated: true });
  }

  async function signOut() {
    await clearAuthToken();
    router.replace("/");
  }

  const menuItems = [
    { label: "Store overview", onPress: () => navigateToSection("overview", 0) },
    { label: "Patient store catalog", onPress: () => navigateToSection("catalog", catalogOffset) },
    { label: "UPI payment setup", onPress: () => navigateToSection("payments", paymentSettingsOffset) },
    { label: "Medicine & care item orders", onPress: () => navigateToSection("orders", ordersOffset) },
  ];

  return <View style={s.page}>
    {!compact ? <View style={s.sidebar}>
    <View style={s.brandMark}><Text style={s.brandGlyph}>+</Text></View>
    <Text style={s.brand}>MEDICAL{"\n"}<Text style={s.brandLight}>STORE MANAGEMENT</Text></Text>
    <Text style={s.navCaption}>WORKSPACE</Text>
    <Pressable onPress={() => navigateToSection("overview", 0)} style={[s.navItem, activeSection === "overview" && s.navItemActive]}>
      <Text style={s.navIcon}>▦</Text><Text style={[s.navText, activeSection === "overview" && s.navTextActive]}>Store overview</Text>
    </Pressable>
    <Pressable onPress={() => navigateToSection("catalog", catalogOffset)} style={[s.navItem, activeSection === "catalog" && s.navItemActive]}>
      <Text style={s.navIcon}>▣</Text><Text style={[s.navText, activeSection === "catalog" && s.navTextActive]}>Patient store catalog</Text>
    </Pressable>
    <Pressable onPress={() => navigateToSection("payments", paymentSettingsOffset)} style={[s.navItem, activeSection === "payments" && s.navItemActive]}>
      <Text style={s.navIcon}>₹</Text><Text style={[s.navText, activeSection === "payments" && s.navTextActive]}>UPI payment setup</Text>
    </Pressable>
    <Pressable onPress={() => navigateToSection("orders", ordersOffset)} style={[s.navItem, activeSection === "orders" && s.navItemActive]}>
      <Text style={s.navIcon}>▤</Text><Text style={[s.navText, activeSection === "orders" && s.navTextActive]}>Medicine & care item orders</Text>
    </Pressable>
    <View style={s.sidebarBottom}>
      <View style={s.sidebarProfile}>
        <ProfilePhotoButton name={managerName || "Store manager"} />
        <View><Text style={s.profileName}>{managerName || "Store manager"}</Text><Text style={s.profileRole}>Store manager</Text></View>
      </View>
      <Pressable onPress={() => router.push("/account-security")} style={s.sidebarAccount}><Text style={s.sidebarAccountText}>Account security</Text></Pressable>
      <Pressable onPress={() => void signOut()} style={s.sidebarSignOut}><Text style={s.sidebarSignOutText}>Sign out</Text></Pressable>
    </View>
    </View> : null}
    <ScrollView ref={scrollRef} style={s.mainScroll} contentContainerStyle={s.content}>
    <View style={s.header}><View><Text style={s.kicker}>CLINIC STORE</Text><Text style={s.title}>Store manager dashboard</Text><Text style={s.muted}>Manage the patient catalog and clinic orders.</Text></View><View style={s.headerActions}><Pressable onPress={() => void load()} style={s.secondary}><Text style={s.secondaryText}>Refresh</Text></Pressable><MobileRoleMenu roleLabel="Store manager" userName={managerName} items={menuItems} /></View></View>
    {error ? <Text style={s.error}>{error}</Text> : null}
    {notice ? <Text style={s.notice}>{notice}</Text> : null}
    {loading ? <ActivityIndicator color="#147D72" /> : <>
    <View onLayout={(event) => setCatalogOffset(event.nativeEvent.layout.y)} style={s.panel}><Text style={s.heading}>Patient store catalog</Text><Text style={s.muted}>Add approved medicines and care items to the patient store.</Text>
        <TextInput value={name} onChangeText={setName} placeholder="Item name" style={s.input} />
        <TextInput value={category} onChangeText={setCategory} placeholder="Category" style={s.input} />
        <TextInput value={description} onChangeText={setDescription} placeholder="Description (optional)" style={s.input} />
        <TextInput value={price} onChangeText={setPrice} placeholder="Price (₹)" keyboardType="decimal-pad" style={s.input} />
        <Pressable disabled={busy} onPress={() => void addProduct()} style={[s.primary, busy && s.disabled]}><Text style={s.primaryText}>{busy ? "Saving…" : "Add catalog item"}</Text></Pressable>
        {products.length ? products.map((product) => <View key={product.id} style={s.row}><View style={s.rowMain}><Text style={s.rowTitle}>{product.name}</Text><Text style={s.muted}>{product.category}{product.description ? ` · ${product.description}` : ""}{!product.active ? " · Inactive" : ""}</Text></View><Text style={s.price}>{money(product.price)}</Text></View>) : <Text style={s.muted}>No clinic-added catalog items yet.</Text>}
      </View>
      <View onLayout={(event) => setPaymentSettingsOffset(event.nativeEvent.layout.y)} style={s.panel}>
        <Text style={s.heading}>UPI payment setup</Text>
        <Text style={s.muted}>Set the clinic UPI ID patients will pay through their preferred UPI app.</Text>
        <TextInput value={upiId} onChangeText={setUpiId} placeholder="clinic@bank" autoCapitalize="none" keyboardType="email-address" style={s.input} />
        <Pressable disabled={busy} onPress={() => void saveUpiId()} style={[s.primary, busy && s.disabled]}><Text style={s.primaryText}>{busy ? "Saving…" : "Save UPI ID"}</Text></Pressable>
        <Text style={s.muted}>UPI transfers are not verified automatically. Confirm receipt in the clinic account before recording payment.</Text>
      </View>
      <View onLayout={(event) => setOrdersOffset(event.nativeEvent.layout.y)} style={s.panel}><Text style={s.heading}>Medicine & care item orders</Text><Text style={s.muted}>{orders.length} recent orders</Text>
        {orders.length ? orders.map((order) => <View key={order.id} style={s.order}>
          <View style={s.row}><View style={s.rowMain}><Text style={s.rowTitle}>Order #{order.id} · {order.patient_name}</Text><Text style={s.muted}>{order.patient_email} · {new Date(order.created_at).toLocaleString()}</Text></View><Text style={s.status}>{label(order.status)}</Text></View>
          <Text style={s.detail}>{order.items.map((item) => `${item.name} × ${item.quantity}`).join(" · ")}</Text>
          <Text style={s.detail}>Delivery address: {order.delivery_address}</Text>
          <Text style={s.detail}>Items {money(order.subtotal)} · delivery {money(order.delivery_charge)}</Text>
          <Text style={s.detail}>Payment: {isUpiPayment(order.payment_method) ? "UPI" : "Cash on delivery"} · {label(order.payment_status)}</Text>
          <Text style={s.detail}>Total {money(order.total_amount)} · Paid {money(order.paid_amount)} · Due {money(order.amount_due)}</Text>
          <Text style={s.detail}>Delivery: {order.delivery_person_name || "Not assigned"}</Text>
          {order.amount_due > 0 && order.status !== "CANCELLED" && isUpiPayment(order.payment_method) ? <Pressable disabled={busy} onPress={() => void recordOrderPayment(order, "UPI")} style={[s.chip, busy && s.disabled]}><Text style={s.chipText}>Confirm UPI payment received</Text></Pressable> : null}
          {order.amount_due > 0 && order.status === "DELIVERED" && order.payment_method === "CASH_ON_DELIVERY" ? <Pressable disabled={busy} onPress={() => void recordOrderPayment(order, "CASH")} style={[s.chip, busy && s.disabled]}><Text style={s.chipText}>Record cash received</Text></Pressable> : null}
          {order.status !== "DELIVERED" && order.status !== "CANCELLED" ? <View style={s.actions}>
            {(transitions[order.status] || []).map((status) => <Pressable key={status} disabled={busy} onPress={() => void updateOrder(order, status)} style={[s.chip, status === "CANCELLED" && s.cancel]}><Text style={[s.chipText, status === "CANCELLED" && s.cancelText]}>{label(status)}</Text></Pressable>)}
          </View> : null}
        </View>) : <Text style={s.muted}>Patient orders will appear here.</Text>}
      </View>
      <DeliveryOrderAssignments />
    </>}
    </ScrollView>
  </View>;
}

const s = StyleSheet.create({
  page: { flex: 1, flexDirection: "row", backgroundColor: "#F4F7F8" },
  sidebar: { width: 250, backgroundColor: "#102C35", padding: 22, paddingTop: 28 },
  brandMark: { width: 38, height: 38, borderRadius: 12, backgroundColor: "#D3F0E6", alignItems: "center", justifyContent: "center", marginBottom: 15 },
  brandGlyph: { fontSize: 25, color: "#147D72", fontWeight: "700", lineHeight: 30 },
  brand: { color: "white", fontWeight: "900", fontSize: 13, letterSpacing: 1.3, lineHeight: 19 },
  brandLight: { color: "#90B4B2", fontSize: 10, letterSpacing: 1.4 },
  navCaption: { marginTop: 45, marginBottom: 14, color: "#759397", fontSize: 10, letterSpacing: 1.5, fontWeight: "800" },
  navItem: { minHeight: 45, flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 11, paddingVertical: 8, marginBottom: 5, borderRadius: 9 },
  navItemActive: { backgroundColor: "#1D444A" },
  navIcon: { color: "#96B4B5", fontSize: 16, width: 18 },
  navText: { flex: 1, color: "#A9C0C0", fontWeight: "600", fontSize: 12 },
  navTextActive: { color: "white", fontWeight: "800" },
  sidebarBottom: { marginTop: "auto", paddingTop: 18, borderTopWidth: 1, borderColor: "#315056", gap: 10 },
  sidebarProfile: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 5 },
  profileName: { color: "white", fontSize: 11, fontWeight: "700" },
  profileRole: { color: "#9AB3B5", fontSize: 9, marginTop: 3 },
  sidebarAccount: { paddingVertical: 9, paddingHorizontal: 11, borderRadius: 8, backgroundColor: "#1D444A" },
  sidebarAccountText: { color: "#D8E6E4", fontSize: 11, fontWeight: "700" },
  sidebarSignOut: { paddingVertical: 9, paddingHorizontal: 11, borderRadius: 8, backgroundColor: "#263F43" },
  sidebarSignOutText: { color: "white", fontSize: 11, fontWeight: "700" },
  mainScroll: { flex: 1 },
  content: { width: "100%", maxWidth: 1000, alignSelf: "center", padding: 20, gap: 16 },
  header: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, paddingVertical: 10 },
  headerActions: { flexDirection: "row", gap: 8 },
  kicker: { color: "#147D72", fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  title: { color: "#19363D", fontSize: 25, fontWeight: "900", marginTop: 5 },
  muted: { color: "#748688", fontSize: 12, marginTop: 5 },
  panel: { backgroundColor: "white", borderWidth: 1, borderColor: "#E5ECEA", borderRadius: 14, padding: 17, gap: 8 },
  heading: { color: "#1D3B40", fontSize: 16, fontWeight: "900" },
  input: { borderWidth: 1, borderColor: "#DCE5E3", borderRadius: 8, padding: 11, color: "#19363D", marginTop: 5 },
  primary: { alignSelf: "flex-start", backgroundColor: "#147D72", borderRadius: 8, paddingVertical: 10, paddingHorizontal: 14, marginVertical: 5 },
  primaryText: { color: "white", fontWeight: "800", fontSize: 12 },
  secondary: { backgroundColor: "white", borderWidth: 1, borderColor: "#D8E1E1", borderRadius: 8, paddingVertical: 9, paddingHorizontal: 11 },
  secondaryText: { color: "#4B6268", fontWeight: "700", fontSize: 11 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10, borderTopWidth: 1, borderColor: "#EEF2F1", paddingVertical: 11 },
  rowMain: { flex: 1 },
  rowTitle: { color: "#29464A", fontSize: 12, fontWeight: "800" },
  price: { color: "#147D72", fontWeight: "900" },
  order: { borderTopWidth: 1, borderColor: "#EEF2F1", paddingTop: 12, marginTop: 8 },
  status: { color: "#147D72", fontSize: 10, fontWeight: "800" },
  detail: { color: "#526A6B", fontSize: 11, marginTop: 7 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginTop: 10 },
  chip: { backgroundColor: "#E6F4EF", borderRadius: 8, paddingVertical: 7, paddingHorizontal: 9 },
  chipText: { color: "#147D72", fontSize: 10, fontWeight: "800" },
  cancel: { backgroundColor: "#FCE9E7" },
  cancelText: { color: "#9C3530" },
  error: { color: "#9C3530", backgroundColor: "#FCE9E7", padding: 10, borderRadius: 8, fontSize: 12 },
  notice: { color: "#28704C", backgroundColor: "#E1F4EB", padding: 10, borderRadius: 8, fontSize: 12 },
  disabled: { opacity: 0.6 },
});
