import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { api } from "../src/services/api";
import { saveSuperAdminToken } from "../src/services/auth";
import { BrandLogo } from "../src/components/BrandLogo";

function errorMessage(error: any) {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((item) => item?.msg).filter(Boolean).join("; ");
  if (error?.request) return `Could not reach the server at ${api.defaults.baseURL}. Check that the backend is running.`;
  return "Unable to sign in. Please try again.";
}

export default function SuperAdminLoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signIn() {
    setBusy(true); setError("");
    try {
      const { data } = await api.post("/api/super-admin/login", {
        email: email.trim().toLowerCase(), password,
      });
      await saveSuperAdminToken(data.access_token);
      router.replace("/super-admin");
    } catch (e: any) { setError(errorMessage(e) || "Unable to sign in."); }
    finally { setBusy(false); }
  }

  return <ScrollView style={{ flex: 1 }} contentContainerStyle={s.page} nestedScrollEnabled showsVerticalScrollIndicator keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag">
    <View style={s.card}>
      <BrandLogo subtitle="HOSPITAL NETWORK" />
      <Text style={s.title}>Super Admin sign in</Text>
      <Text style={s.subtitle}>Sign in to manage registered hospitals.</Text>
      <Text style={s.label}>Email</Text>
      <TextInput style={s.input} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" placeholder="Admin email" placeholderTextColor="#8B98A8" returnKeyType="next" />
      <Text style={s.label}>Password</Text>
      <TextInput style={s.input} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="Password" placeholderTextColor="#8B98A8" onSubmitEditing={() => void signIn()} />
      {error ? <Text style={s.error}>{error}</Text> : null}
      <Pressable style={[s.button, busy && s.disabled]} onPress={() => void signIn()} disabled={busy || !email.trim() || !password}>
        {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.buttonText}>Sign in</Text>}
      </Pressable>
      <Pressable style={s.backButton} onPress={() => router.push("/forgot-password?account=super-admin")}><Text style={s.link}>Forgot password? Recover with SMS</Text></Pressable>
      <Pressable style={s.backButton} onPress={() => router.replace("/")}><Text style={s.link}>Return to hospital sign in</Text></Pressable>
    </View>
  </ScrollView>;
}

const s = StyleSheet.create({
  page: { flexGrow: 1, justifyContent: "center", alignItems: "center", padding: 20, backgroundColor: "#F3F6FA" },
  card: { width: "100%", maxWidth: 430, gap: 14, padding: 30, borderRadius: 18, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E1E8F0" },
  eyebrow: { color: "#1769AA", fontSize: 11, fontWeight: "900", letterSpacing: 1.2 },
  title: { color: "#172B45", fontSize: 28, fontWeight: "900", marginTop: 2 },
  subtitle: { color: "#6B7B8E", fontSize: 13, marginTop: 4, marginBottom: 5 },
  label: { color: "#34485F", fontWeight: "800", fontSize: 12 },
  input: { borderWidth: 1, borderColor: "#D6DFE9", borderRadius: 9, paddingHorizontal: 12, paddingVertical: 12, color: "#172B45", backgroundColor: "#FFFFFF" },
  error: { color: "#9B2C20", backgroundColor: "#FFF0EE", borderRadius: 9, padding: 11, fontSize: 12 },
  button: { backgroundColor: "#1769AA", borderRadius: 9, padding: 13, alignItems: "center", marginTop: 4 },
  disabled: { opacity: 0.65 },
  buttonText: { color: "#FFFFFF", fontWeight: "900" },
  backButton: { alignItems: "center", paddingVertical: 5 },
  link: { color: "#1769AA", fontWeight: "800", fontSize: 13 },
});
