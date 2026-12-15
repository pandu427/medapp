import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { api } from "../services/api";
import { getAuthToken } from "../services/auth";

type DeliveryStaff = { id: number; name: string; email: string };
type DeliveryOrder = { id: number; status: string; patient_name: string; items: { name: string; quantity: number }[]; delivery_person_id: number | null; delivery_person_name: string | null };
type AssignmentPage = { items: DeliveryOrder[]; total: number; page: number; page_size: number };
const PAGE_SIZE = 5;

export default function DeliveryOrderAssignments() {
  const [orders, setOrders] = useState<DeliveryOrder[]>([]);
  const [page, setPage] = useState(1);
  const [totalOrders, setTotalOrders] = useState(0);
  const [staff, setStaff] = useState<DeliveryStaff[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [openOrderId, setOpenOrderId] = useState<number | null>(null);

  const load = useCallback(async (requestedPage = 1) => {
    setLoading(true); setError("");
    try {
      const token = await getAuthToken();
      if (token) api.defaults.headers.common.Authorization = `Bearer ${token}`;
      const [orderResult, staffResult] = await Promise.all([
        api.get<AssignmentPage>("/api/v1/orders/assignable", { params: { page: requestedPage, page_size: PAGE_SIZE } }),
        api.get<DeliveryStaff[]>("/api/v1/orders/delivery-staff"),
      ]);
      setOrders(orderResult.data.items); setPage(orderResult.data.page);
      setTotalOrders(orderResult.data.total); setStaff(staffResult.data);
    } catch (e: any) { setError(e?.response?.data?.detail || "Unable to load medicine orders."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(1); }, [load]);

  async function assign(order: DeliveryOrder, deliveryPersonId: number | null) {
    setSavingId(order.id); setError(""); setNotice("");
    try {
      await api.patch(`/api/v1/orders/admin/${order.id}/delivery-person`, { delivery_person_id: deliveryPersonId });
      const person = staff.find((item) => item.id === deliveryPersonId);
      setOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, delivery_person_id: deliveryPersonId, delivery_person_name: person?.name || null }
        : item));
      setNotice(`Order #${order.id} ${person ? `assigned to ${person.name}` : "unassigned"}.`);
    } catch (e: any) { setError(e?.response?.data?.detail || "Could not assign this order."); }
    finally { setSavingId(null); }
  }

  const pageCount = Math.max(1, Math.ceil(totalOrders / PAGE_SIZE));

  return <View style={s.card}>
    <View style={s.headingRow}><View><Text style={s.title}>Medicine delivery assignments</Text><Text style={s.sub}>Assign each order to the delivery person responsible for it.</Text></View><Pressable disabled={loading} onPress={() => void load(page)} style={[s.refresh, loading && s.disabled]}><Text style={s.refreshText}>{loading ? "Refreshing…" : "↻ Refresh"}</Text></Pressable></View>
    {error ? <Text style={s.error}>{error}</Text> : null}{notice ? <Text style={s.notice}>{notice}</Text> : null}
    {loading ? <View style={s.loading}><ActivityIndicator color="#147D72" /><Text style={s.sub}>Loading orders…</Text></View> : !orders.length ? <Text style={s.sub}>No active medicine orders to assign.</Text> : orders.map((order) => <View key={order.id} style={s.order}>
      <View style={s.orderTop}><Text style={s.orderTitle}>Order #{order.id} · {order.patient_name}</Text><Text style={s.status}>{order.status.replaceAll("_", " ")}</Text></View>
      <Text style={s.items}>{order.items.map((item) => `${item.name} × ${item.quantity}`).join(" · ")}</Text>
      <Pressable disabled={savingId === order.id || ["DELIVERED", "CANCELLED"].includes(order.status)} onPress={() => setOpenOrderId(openOrderId === order.id ? null : order.id)} style={s.dropdown}><Text style={s.dropdownText}>{savingId === order.id ? "Saving assignment…" : order.delivery_person_name || "No delivery person assigned"}</Text><Text style={s.dropdownArrow}>{openOrderId === order.id ? "▴" : "▾"}</Text></Pressable>
      {openOrderId === order.id ? <View style={s.dropdownMenu}>{staff.map((person) => <Pressable key={person.id} disabled={savingId === order.id} onPress={() => { setOpenOrderId(null); void assign(order, person.id); }} style={[s.dropdownOption, order.delivery_person_id === person.id && s.dropdownOptionSelected]}><Text style={s.staffText}>{person.name}{order.delivery_person_id === person.id ? " · Assigned" : ""}</Text></Pressable>)}{order.delivery_person_id ? <Pressable disabled={savingId === order.id} onPress={() => { setOpenOrderId(null); void assign(order, null); }} style={s.dropdownOption}><Text style={s.clearText}>Remove assignment</Text></Pressable> : null}{!staff.length ? <Text style={s.emptyStaff}>No active delivery staff. Ask an admin to add a Delivery account.</Text> : null}</View> : null}
    </View>)}
    {!loading && orders.length > 0 && !staff.length ? <Text style={s.error}>No active delivery staff. Ask an admin to add a Delivery account first.</Text> : null}
    {!loading && totalOrders > PAGE_SIZE ? <View style={s.pagination}>
      <Pressable accessibilityRole="button" disabled={page <= 1} onPress={() => void load(page - 1)} style={[s.pageButton, page <= 1 && s.disabled]}>
        <Text style={s.pageButtonText}>‹ Previous</Text>
      </Pressable>
      <Text style={s.pageLabel}>Page {page} of {pageCount} · {totalOrders} orders</Text>
      <Pressable accessibilityRole="button" disabled={page >= pageCount} onPress={() => void load(page + 1)} style={[s.pageButton, page >= pageCount && s.disabled]}>
        <Text style={s.pageButtonText}>Next ›</Text>
      </Pressable>
    </View> : null}
  </View>;
}

const s = StyleSheet.create({
  card: { backgroundColor: "white", borderWidth: 1, borderColor: "#E2EBE8", borderRadius: 14, padding: 17, gap: 10 },
  headingRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  title: { color: "#1D3B40", fontSize: 16, fontWeight: "900" }, sub: { color: "#788B8C", fontSize: 11, marginTop: 4 },
  refresh: { backgroundColor: "#EFF6F3", borderRadius: 8, paddingVertical: 8, paddingHorizontal: 10 }, refreshText: { color: "#147D72", fontSize: 11, fontWeight: "800" },
  loading: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12 }, error: { color: "#A43932", backgroundColor: "#FCE9E7", padding: 9, borderRadius: 7, fontSize: 11 }, notice: { color: "#28704C", backgroundColor: "#E1F4EB", padding: 9, borderRadius: 7, fontSize: 11 },
  pagination: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, borderTopWidth: 1, borderColor: "#EDF2F1", paddingTop: 12, marginTop: 4 },
  pageButton: { borderWidth: 1, borderColor: "#DCE6E3", borderRadius: 8, paddingVertical: 8, paddingHorizontal: 10 },
  pageButtonText: { color: "#35615D", fontSize: 10, fontWeight: "800" },
  pageLabel: { flexGrow: 1, color: "#748688", fontSize: 10, textAlign: "center" },
  order: { borderTopWidth: 1, borderColor: "#EDF2F1", paddingTop: 12, gap: 5 }, orderTop: { flexDirection: "row", justifyContent: "space-between", gap: 8 }, orderTitle: { flex: 1, color: "#29464A", fontSize: 12, fontWeight: "800" }, status: { color: "#627879", fontSize: 9, fontWeight: "800" }, items: { color: "#50696A", fontSize: 11 },
  dropdown: { borderWidth: 1, borderColor: "#C8D8D3", borderRadius: 8, paddingHorizontal: 11, paddingVertical: 9, flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 5 }, dropdownText: { color: "#405B59", fontSize: 11, fontWeight: "700" }, dropdownArrow: { color: "#147D72", fontSize: 12 }, dropdownMenu: { borderWidth: 1, borderColor: "#DCE6E3", borderRadius: 8, overflow: "hidden" }, dropdownOption: { paddingHorizontal: 11, paddingVertical: 9, borderTopWidth: 1, borderColor: "#EDF2F1" }, dropdownOptionSelected: { backgroundColor: "#E6F4EF" }, emptyStaff: { padding: 10, color: "#A43932", fontSize: 10 }, staffText: { color: "#526A6B", fontSize: 10, fontWeight: "700" }, clearText: { color: "#A43932", fontSize: 10, fontWeight: "700" }, disabled: { opacity: 0.5 },
});
