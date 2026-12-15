import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { api } from "../src/services/api";
import { clearAuthToken, getAuthToken } from "../src/services/auth";
import MobileRoleMenu from "../src/components/MobileRoleMenu";

type Product = { id: string; name: string; category: string; description: string; price: number; active: boolean };

export default function AdminCatalogPage() {
  const { width } = useWindowDimensions();
  const compact = width < 900;
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const token = await getAuthToken();
      if (!token) { router.replace("/"); return; }
      api.defaults.headers.common.Authorization = `Bearer ${token}`;
      const me = await api.get("/api/v1/auth/me");
      if (!["CLINIC_ADMIN", "SUPER_ADMIN"].includes(me.data.role)) {
        router.replace(me.data.role === "STORE_MANAGER" ? "/store-manager" : "/dashboard");
        return;
      }
      const response = await api.get<Product[]>("/api/v1/orders/admin/products");
      setProducts(response.data);
    } catch (e: any) {
      if (e?.response?.status === 401) router.replace("/");
      else setError(e?.response?.data?.detail || "Unable to load the clinic catalog.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return <View style={s.page}>
    <View style={s.stickyHeader}><View style={s.header}>
      <View><Text style={s.kicker}>ADMIN · READ ONLY</Text><Text style={s.title}>Patient store catalog</Text><Text style={s.muted}>View the clinic items available to patients.</Text></View>
      <View style={s.actions}><Pressable onPress={() => router.replace("/admin")} style={s.button}><Text style={s.buttonText}>Admin workspace</Text></Pressable><MobileRoleMenu roleLabel="Clinic admin" items={[{ label: "Admin workspace", onPress: () => router.replace("/admin") }, { label: "Appointments", onPress: () => router.push("/appointments") }]} />{!compact && <Pressable onPress={async () => { await clearAuthToken(); router.replace("/"); }} style={s.button}><Text style={s.buttonText}>Sign out</Text></Pressable>}</View>
    </View></View>
    <ScrollView style={s.scroll} contentContainerStyle={s.content}>
      {error ? <Text style={s.error}>{error}</Text> : null}
      <View style={s.panel}>
        {loading ? <ActivityIndicator color="#147D72" /> : products.length ? products.map((product) => <View key={product.id} style={s.product}>
          <View style={{ flex: 1 }}><Text style={s.name}>{product.name}</Text><Text style={s.muted}>{product.category}{product.description ? ` · ${product.description}` : ""}</Text></View>
          <View style={s.right}><Text style={s.price}>₹{product.price.toFixed(2)}</Text><Text style={product.active ? s.active : s.inactive}>{product.active ? "Active" : "Inactive"}</Text></View>
        </View>) : <Text style={s.muted}>No clinic-added items are in the catalog.</Text>}
      </View>
    </ScrollView>
  </View>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#F4F7F8" },
  scroll: { flex: 1 },
  content: { width: "100%", maxWidth: 900, alignSelf: "center", padding: 20, gap: 16 },
  stickyHeader: { backgroundColor: "#F4F7F8", borderBottomWidth: 1, borderBottomColor: "#E5ECEA", zIndex: 1, elevation: 3 },
  header: { width: "100%", maxWidth: 900, alignSelf: "center", flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, padding: 20 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  kicker: { color: "#147D72", fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  title: { color: "#19363D", fontSize: 25, fontWeight: "900", marginTop: 5 },
  muted: { color: "#748688", fontSize: 12, marginTop: 5 },
  button: { backgroundColor: "white", borderWidth: 1, borderColor: "#D8E1E1", borderRadius: 8, paddingVertical: 9, paddingHorizontal: 11 },
  buttonText: { color: "#4B6268", fontWeight: "700", fontSize: 11 },
  panel: { padding: 17, backgroundColor: "white", borderWidth: 1, borderColor: "#E5ECEA", borderRadius: 14 },
  product: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12, borderTopWidth: 1, borderColor: "#EEF2F1", paddingVertical: 13 },
  name: { color: "#29464A", fontSize: 12, fontWeight: "800" },
  right: { alignItems: "flex-end", gap: 4 },
  price: { color: "#147D72", fontWeight: "900" },
  active: { color: "#28704C", fontSize: 10, fontWeight: "700" },
  inactive: { color: "#9C3530", fontSize: 10, fontWeight: "700" },
  error: { color: "#9C3530", backgroundColor: "#FCE9E7", padding: 10, borderRadius: 8, fontSize: 12 },
});
