import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { api } from "../src/services/api";
import { clearAuthToken, getAuthToken } from "../src/services/auth";
import MobileRoleMenu from "../src/components/MobileRoleMenu";

type CurrentUser = { role: string; clinic_name?: string };

function requestError(error: any) {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((item) => item?.msg).filter(Boolean).join("; ");
  if (error?.request) return `Could not reach the server at ${api.defaults.baseURL}. Check that the backend is running.`;
  return "Unable to create the administrator. Please try again.";
}

export default function CreateAdminUserPage() {
  const { width } = useWindowDimensions();
  const compact = width < 900;
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    async function loadUser() {
      try {
        const token = await getAuthToken();
        if (!token) { router.replace("/"); return; }
        api.defaults.headers.common.Authorization = `Bearer ${token}`;
        const { data } = await api.get("/api/v1/auth/me");
        if (data.role !== "CLINIC_ADMIN") {
          router.replace(data.role === "SUPER_ADMIN" ? "/admin" : "/dashboard");
          return;
        }
        if (active) setCurrentUser(data);
      } catch (e: any) {
        if (e?.response?.status === 401) router.replace("/");
        else if (active) setError(requestError(e));
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadUser();
    return () => { active = false; };
  }, []);

  async function submit() {
    if (!fullName.trim()) { setError("Enter the administrator’s full name."); return; }
    const mobileDigits = mobile.replace(/\D/g, "");
    if (!/^\+?[0-9\s().-]+$/.test(mobile.trim()) || mobileDigits.length < 7 || mobileDigits.length > 15) { setError("Enter a valid mobile number with 7 to 15 digits."); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email.trim())) { setError("Enter a valid email address."); return; }
    if (password.length < 10) { setError("Use a password with at least 10 characters."); return; }
    if (password !== confirmPassword) { setError("The passwords do not match."); return; }

    setBusy(true); setError(""); setNotice("");
    try {
      await api.post("/api/v1/admin/staff", {
        full_name: fullName.trim(),
        mobile: mobile.trim(),
        email: email.trim().toLowerCase(),
        password,
        role: "CLINIC_ADMIN",
      });
      setFullName(""); setMobile(""); setEmail(""); setPassword(""); setConfirmPassword("");
      setNotice("Clinic administrator created successfully. They can now sign in with these credentials.");
    } catch (e: any) {
      setError(requestError(e));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <View style={s.loading}><ActivityIndicator color="#147D72" /><Text style={s.muted}>Checking administrator access…</Text></View>;

  return <ScrollView style={s.scroll} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag">
    <View style={s.card}>
      <View style={s.cardHeader}><View style={s.cardHeaderCopy}><Text style={s.eyebrow}>HOSPITAL ADMINISTRATION</Text><Text style={s.title}>Create admin user</Text></View><MobileRoleMenu roleLabel="Clinic admin" userName={currentUser?.clinic_name} items={[{ label: "Admin workspace", onPress: () => router.replace("/admin") }]} /></View>
      <Text style={s.subtitle}>Create another clinic administrator account for {currentUser?.clinic_name || "your hospital"}.</Text>
      <Text style={s.label}>Hospital name</Text>
      <View style={s.readOnlyField}><Text style={s.readOnlyText}>{currentUser?.clinic_name || "Your assigned hospital"}</Text></View>
      <Text style={s.label}>Full name</Text>
      <TextInput value={fullName} onChangeText={setFullName} autoCapitalize="words" placeholder="Administrator’s full name" placeholderTextColor="#8B98A8" style={s.input} />
      <Text style={s.label}>Mobile number</Text>
      <TextInput value={mobile} onChangeText={setMobile} keyboardType="phone-pad" maxLength={30} placeholder="e.g. +91 98765 43210" placeholderTextColor="#8B98A8" style={s.input} />
      <Text style={s.label}>Email address</Text>
      <TextInput value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" placeholder="admin@hospital.com" placeholderTextColor="#8B98A8" style={s.input} />
      <Text style={s.label}>Password</Text>
      <TextInput value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" placeholder="At least 10 characters" placeholderTextColor="#8B98A8" style={s.input} />
      <Text style={s.label}>Confirm password</Text>
      <TextInput value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry autoCapitalize="none" placeholder="Enter the password again" placeholderTextColor="#8B98A8" style={s.input} />
      {error ? <Text style={s.error}>{error}</Text> : null}
      {notice ? <Text style={s.notice}>{notice}</Text> : null}
      <Pressable disabled={busy || !currentUser} onPress={() => void submit()} style={[s.button, (busy || !currentUser) && s.disabled]}>
        {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.buttonText}>Create administrator</Text>}
      </Pressable>
      <Pressable disabled={busy} onPress={() => router.replace("/admin")} style={s.back}><Text style={s.link}>Back to admin workspace</Text></Pressable>
      {!compact && <Pressable disabled={busy} onPress={async () => { await clearAuthToken(); router.replace("/"); }} style={s.back}><Text style={s.link}>Sign out</Text></Pressable>}
    </View>
  </ScrollView>;
}

const s = StyleSheet.create({
  scroll: { flex: 1 },
  page: { flexGrow: 1, justifyContent: "center", alignItems: "center", padding: 20, backgroundColor: "#F3F6FA" },
  card: { width: "100%", maxWidth: 480, gap: 12, padding: 28, borderRadius: 18, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E1E8F0" },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  cardHeaderCopy: { flex: 1, gap: 5 },
  loading: { flex: 1, justifyContent: "center", alignItems: "center", gap: 10 },
  eyebrow: { color: "#147D72", fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  title: { color: "#19363D", fontSize: 25, fontWeight: "900" },
  subtitle: { color: "#6B7B8E", fontSize: 13, marginBottom: 4 },
  label: { color: "#34485F", fontWeight: "800", fontSize: 12, marginTop: 3 },
  input: { borderWidth: 1, borderColor: "#D6DFE9", borderRadius: 9, paddingHorizontal: 12, paddingVertical: 12, color: "#172B45" },
  readOnlyField: { borderWidth: 1, borderColor: "#D6DFE9", borderRadius: 9, paddingHorizontal: 12, paddingVertical: 12, backgroundColor: "#F3F6FA" },
  readOnlyText: { color: "#53657A" },
  error: { color: "#9B2C20", backgroundColor: "#FFF0EE", borderRadius: 9, padding: 11, fontSize: 12 },
  notice: { color: "#17633A", backgroundColor: "#E8F6ED", borderRadius: 9, padding: 11, fontSize: 12 },
  button: { backgroundColor: "#147D72", borderRadius: 9, padding: 13, alignItems: "center", marginTop: 4 },
  disabled: { opacity: 0.65 },
  buttonText: { color: "#FFFFFF", fontWeight: "900" },
  back: { alignItems: "center", paddingVertical: 5 },
  link: { color: "#147D72", fontWeight: "800", fontSize: 13 },
  muted: { color: "#6B7B8E", fontSize: 13 },
});
