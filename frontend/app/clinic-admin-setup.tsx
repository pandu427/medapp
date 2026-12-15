import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { api } from "../src/services/api";
import { saveAuthToken } from "../src/services/auth";

type Hospital = { id: number; name: string; address?: string; admin_setup_available: boolean };

function requestError(error: any) {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((item) => item?.msg).filter(Boolean).join("; ");
  if (error?.request) return `Could not reach the server at ${api.defaults.baseURL}. Check that the backend is running.`;
  return "Unable to complete setup. Please try again.";
}

export default function ClinicAdminSetupPage() {
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [selected, setSelected] = useState<Hospital | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api.get("/api/v1/auth/hospitals")
      .then(({ data }) => setHospitals(data.filter((hospital: Hospital) => hospital.admin_setup_available)))
      .catch((e) => setError(requestError(e)))
      .finally(() => setLoading(false));
  }, []);

  async function submit() {
    if (!selected) { setError("Choose a hospital."); return; }
    if (!fullName.trim() || !email.trim()) { setError("Enter your name and email address."); return; }
    const mobileDigits = mobile.replace(/\D/g, "");
    if (!/^\+?[0-9\s().-]+$/.test(mobile.trim()) || mobileDigits.length < 7 || mobileDigits.length > 15) { setError("Enter a valid mobile number with 7 to 15 digits."); return; }
    if (password.length < 10) { setError("Use a password with at least 10 characters."); return; }
    if (password !== confirmPassword) { setError("The passwords do not match."); return; }
    setBusy(true); setError("");
    try {
      const { data } = await api.post("/api/v1/auth/setup-admin", {
        full_name: fullName.trim(), email: email.trim().toLowerCase(), password, mobile: mobile.trim(), hospital_id: selected.id,
      });
      await saveAuthToken(data.access_token);
      router.replace("/admin");
    } catch (e: any) { setError(requestError(e)); }
    finally { setBusy(false); }
  }

  return <ScrollView style={{ flex: 1 }} contentContainerStyle={s.page} nestedScrollEnabled showsVerticalScrollIndicator keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag">
    <View style={s.card}>
      <Text style={s.eyebrow}>HOSPITAL ADMINISTRATION</Text>
      <Text style={s.title}>Set up clinic administrator</Text>
      <Text style={s.subtitle}>Choose a hospital that needs its first administrator.</Text>
      {loading ? <ActivityIndicator color="#1769AA" /> : hospitals.length ? hospitals.map((hospital) => <Pressable key={hospital.id} onPress={() => setSelected(hospital)} style={[s.hospital, selected?.id === hospital.id && s.hospitalSelected]}>
        <Text style={s.hospitalName}>{hospital.name}</Text><Text style={s.hospitalAddress}>{hospital.address || "Hospital"}</Text>
      </Pressable>) : <Text style={s.empty}>No active hospitals are waiting for a first administrator.</Text>}
      {selected ? <Text style={s.selected}>Selected: {selected.name}</Text> : null}
      <Text style={s.label}>Administrator name</Text>
      <TextInput style={s.input} value={fullName} onChangeText={setFullName} autoCapitalize="words" placeholder="Full name" placeholderTextColor="#8B98A8" />
      <Text style={s.label}>Mobile number</Text>
      <TextInput style={s.input} value={mobile} onChangeText={setMobile} keyboardType="phone-pad" maxLength={30} placeholder="e.g. +91 98765 43210" placeholderTextColor="#8B98A8" />
      <Text style={s.label}>Email</Text>
      <TextInput style={s.input} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" placeholder="admin@hospital.com" placeholderTextColor="#8B98A8" />
      <Text style={s.label}>Password</Text>
      <TextInput style={s.input} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" placeholder="At least 10 characters" placeholderTextColor="#8B98A8" />
      <Text style={s.label}>Confirm password</Text>
      <TextInput style={s.input} value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry autoCapitalize="none" placeholder="Enter the password again" placeholderTextColor="#8B98A8" />
      {error ? <Text style={s.error}>{error}</Text> : null}
      <Pressable style={[s.button, busy && s.disabled]} onPress={() => void submit()} disabled={busy || loading || !selected}>
        {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.buttonText}>Create administrator</Text>}
      </Pressable>
      <Pressable style={s.back} onPress={() => router.replace("/")}><Text style={s.link}>Return to patient sign in</Text></Pressable>
    </View>
  </ScrollView>;
}

const s = StyleSheet.create({
  page: { flexGrow: 1, justifyContent: "center", alignItems: "center", padding: 20, backgroundColor: "#F3F6FA" },
  card: { width: "100%", maxWidth: 480, gap: 12, padding: 28, borderRadius: 18, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E1E8F0" },
  eyebrow: { color: "#1769AA", fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  title: { color: "#172B45", fontSize: 25, fontWeight: "900" },
  subtitle: { color: "#6B7B8E", fontSize: 13, marginBottom: 4 },
  hospital: { borderWidth: 1, borderColor: "#D6DFE9", borderRadius: 9, padding: 12, gap: 4 },
  hospitalSelected: { borderColor: "#1769AA", backgroundColor: "#F0F7FD" },
  hospitalName: { color: "#172B45", fontWeight: "800" },
  hospitalAddress: { color: "#7A899A", fontSize: 11 },
  empty: { color: "#738398", fontSize: 13, paddingVertical: 10 },
  selected: { color: "#1769AA", fontWeight: "800", fontSize: 12 },
  label: { color: "#34485F", fontWeight: "800", fontSize: 12, marginTop: 3 },
  input: { borderWidth: 1, borderColor: "#D6DFE9", borderRadius: 9, paddingHorizontal: 12, paddingVertical: 12, color: "#172B45" },
  error: { color: "#9B2C20", backgroundColor: "#FFF0EE", borderRadius: 9, padding: 11, fontSize: 12 },
  button: { backgroundColor: "#1769AA", borderRadius: 9, padding: 13, alignItems: "center", marginTop: 4 },
  disabled: { opacity: 0.65 },
  buttonText: { color: "#FFFFFF", fontWeight: "900" },
  back: { alignItems: "center", paddingVertical: 5 },
  link: { color: "#1769AA", fontWeight: "800", fontSize: 13 },
});
