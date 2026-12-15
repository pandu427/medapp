import { useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, ActivityIndicator } from "react-native";
import { router } from "expo-router";
import { api } from "../src/services/api";
import { saveAuthToken } from "../src/services/auth";
import { BrandLogo } from "../src/components/BrandLogo";

export default function LoginScreen() {
  const [registering, setRegistering] = useState(false);
  const [settingUpAdmin, setSettingUpAdmin] = useState(false);
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [hospitals, setHospitals] = useState<any[]>([]);
  const [loadingHospitals, setLoadingHospitals] = useState(false);
  const [selectedHospital, setSelectedHospital] = useState<any>(null);
  const [hospitalError, setHospitalError] = useState("");
  const availableHospitals = settingUpAdmin ? hospitals.filter((hospital) => hospital.admin_setup_available) : hospitals;

  useEffect(() => {
    if (!settingUpAdmin) return;
    setLoadingHospitals(true); setHospitalError("");
    api.get("/api/v1/auth/hospitals")
      .then(({ data }) => setHospitals(data))
      .catch(() => setHospitalError("Unable to load hospitals. Please try again."))
      .finally(() => setLoadingHospitals(false));
  }, [registering, settingUpAdmin]);

  function switchMode() {
    setRegistering((value) => !value);
    setSettingUpAdmin(false);
    setError(""); setFullName(""); setPhone(""); setConfirmPassword(""); setEmail(""); setPassword("");
    setSelectedHospital(null); setHospitalError("");
  }

  function startAdminSetup() {
    setRegistering(false); setSettingUpAdmin(true);
    setError(""); setFullName(""); setPhone(""); setConfirmPassword(""); setEmail(""); setPassword("");
    setSelectedHospital(null); setHospitalError("");
  }

  async function submit() {
    setError("");
    if (registering || settingUpAdmin) {
      if (settingUpAdmin && !selectedHospital) { setError("Choose a hospital before creating your account."); return; }
      if (!fullName.trim() || !email.trim()) { setError("Enter your name and email address."); return; }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email.trim())) { setError("Enter a valid email address, for example name@gmail.com or name@clinic.in."); return; }
      const phoneDigits = phone.replace(/\D/g, "");
      if ((registering || settingUpAdmin) && (!/^\+?[0-9\s().-]+$/.test(phone.trim()) || phoneDigits.length < 7 || phoneDigits.length > 15)) { setError("Enter a valid mobile number with 7 to 15 digits."); return; }
      if (password.length < 10) { setError("Use a password with at least 10 characters."); return; }
      if (password !== confirmPassword) { setError("The passwords do not match."); return; }
    }
    setBusy(true);
    try {
      if (registering) {
        const { data } = await api.post("/api/v1/auth/register", { full_name: fullName.trim(), email: email.trim().toLowerCase(), password, mobile: phone.trim() });
        await saveAuthToken(data.access_token);
        router.replace("/dashboard");
        return;
      }
      const { data } = settingUpAdmin
        ? await api.post("/api/v1/auth/setup-admin", { full_name: fullName.trim(), email: email.trim().toLowerCase(), password, mobile: phone.trim(), hospital_id: selectedHospital.id })
        : await api.post("/api/v1/auth/login", { email: email.trim().toLowerCase(), password });
      await saveAuthToken(data.access_token);
      const role = data.user?.role;
      const isAdmin = role === "SUPER_ADMIN" || role === "CLINIC_ADMIN";
      router.replace(isAdmin ? "/admin" : role === "DOCTOR" ? "/doctor" : role === "RECEPTIONIST" ? "/reception" : role === "SCANNING" ? "/scanning" : role === "LABORATORY" ? "/laboratory" : role === "DELIVERY" ? "/delivery" : role === "STORE_MANAGER" ? "/store-manager" : "/dashboard");
    } catch (e: any) {
      const detail = e?.response?.data?.detail;
      setError(typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map((item) => item?.msg).filter(Boolean).join("; ") : e?.request ? `Could not reach the server at ${api.defaults.baseURL}. Check that the backend is running and the API URL is correct.` : "Unable to complete your request. Please try again.");
    } finally { setBusy(false); }
  }

  return <ScrollView style={s.scroll} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag" showsVerticalScrollIndicator>
  <View style={s.panel}>
    <BrandLogo />
    <Text style={s.title}>{settingUpAdmin ? "Set up your clinic" : registering ? "Create your account" : "Welcome back"}</Text>
    <Text style={s.sub}>{settingUpAdmin ? "Create the first clinic administrator account." : registering ? "Register as a patient to access your health dashboard." : "Sign in to your clinic workspace."}</Text>
    {settingUpAdmin ? <View style={s.hospitalSection}><Text style={s.label}>Choose your hospital</Text><Text style={s.hospitalHint}>Select a hospital that still needs its first administrator.</Text>{loadingHospitals ? <ActivityIndicator color="#1677C8" /> : hospitalError ? <Text style={s.error}>{hospitalError}</Text> : availableHospitals.length ? availableHospitals.map((hospital) => <Pressable key={hospital.id} disabled={!!selectedHospital && selectedHospital.id !== hospital.id} onPress={() => setSelectedHospital(hospital)} style={[s.hospitalOption, selectedHospital?.id === hospital.id && s.hospitalSelected, selectedHospital && selectedHospital.id !== hospital.id && s.hospitalDimmed]}><Text style={s.hospitalName}>{hospital.name}</Text><Text style={s.hospitalAddress}>{hospital.address || "Hospital"}</Text></Pressable>) : <Text style={s.hospitalHint}>All active hospitals already have an administrator.</Text>}</View> : null}
    {settingUpAdmin && selectedHospital ? <View style={s.selectedBanner}><Text style={s.selectedText}>Selected hospital: {selectedHospital.name}</Text><Pressable disabled={busy} onPress={() => setSelectedHospital(null)}><Text style={s.changeHospital}>Change</Text></Pressable></View> : null}
    {(registering || settingUpAdmin) ? <><Text style={s.label}>Full name</Text><TextInput style={s.input} autoCapitalize="words" value={fullName} onChangeText={setFullName} placeholder="Your name" placeholderTextColor="#91A0AE" /></> : null}
    {(registering || settingUpAdmin) ? <><Text style={s.label}>Mobile number (required)</Text><TextInput style={s.input} value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" maxLength={30} placeholder="e.g. +91 98765 43210" placeholderTextColor="#91A0AE" /></> : null}
    <><Text style={s.label}>Email / username</Text><TextInput style={s.input} autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} placeholder="you@example.com" placeholderTextColor="#91A0AE" /><Text style={s.label}>Password</Text><PasswordInput value={password} onChangeText={setPassword} placeholder="Enter your password" visible={showPassword} onToggle={() => setShowPassword((value) => !value)} />{registering || settingUpAdmin ? <><Text style={s.label}>Confirm password</Text><PasswordInput value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Enter your password again" visible={showConfirmPassword} onToggle={() => setShowConfirmPassword((value) => !value)} /></> : null}</>
    {error ? <Text style={s.error}>{error}</Text> : null}
    {(!settingUpAdmin || !!selectedHospital) ? <Pressable style={[s.button, busy && s.disabled]} onPress={() => void submit()} disabled={busy || (settingUpAdmin && !selectedHospital)}>
      <Text style={s.buttonText}>{busy ? (registering || settingUpAdmin ? "Creating account…" : "Signing in…") : settingUpAdmin ? "Create clinic admin" : registering ? "Register" : "Sign in"}</Text>
    </Pressable> : null}
    {!settingUpAdmin && <Pressable onPress={switchMode} disabled={busy} style={s.switchButton}><Text style={s.switchText}>{registering ? "Already have an account? Sign in" : "New patient? Create an account"}</Text></Pressable>}
    {!registering && !settingUpAdmin ? <Pressable onPress={() => router.push("/forgot-password")} disabled={busy} style={s.switchButton}><Text style={s.switchText}>Forgot password? Recover with SMS</Text></Pressable> : null}
    {!registering && !settingUpAdmin ? <Text style={s.hint}>Sign in with your account, or create a patient account.</Text> : <Text style={s.hint}>{settingUpAdmin ? "The first administrator account is created for the selected hospital." : "Choose your hospital from your patient dashboard after creating your account. Use a valid phone number and a password with at least 10 characters."}</Text>}
  </View></ScrollView>;
}

const s = StyleSheet.create({
  scroll: { flex: 1 },
  page: { flexGrow: 1, backgroundColor: "#F1F5F9", justifyContent: "center", alignItems: "center", padding: 20, paddingVertical: 24 },
  panel: { width: "100%", maxWidth: 440, backgroundColor: "white", padding: 28, borderRadius: 18, gap: 12 },
  brand: { fontSize: 12, fontWeight: "800", color: "#1677C8", letterSpacing: 1 },
  title: { fontSize: 30, fontWeight: "800", color: "#14243A" },
  sub: { color: "#64748B", marginBottom: 8 },
  label: { fontWeight: "700", color: "#334155" },
  input: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 10, padding: 13, color: "#0F172A" },
  passwordRow: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 10 }, passwordInput: { flex: 1, borderWidth: 0 }, eyeButton: { width: 44, height: 46, alignItems: "center", justifyContent: "center" }, eyeOuter: { width: 18, height: 12, borderWidth: 1.5, borderColor: "#64748B", borderRadius: 9, alignItems: "center", justifyContent: "center" }, eyePupil: { width: 5, height: 5, borderRadius: 3, backgroundColor: "#64748B" }, eyeSlash: { position: "absolute", width: 23, height: 1.5, backgroundColor: "#64748B", transform: [{ rotate: "-42deg" }] },
  button: { backgroundColor: "#1677C8", padding: 15, borderRadius: 10, alignItems: "center", marginTop: 8 },
  disabled: { opacity: 0.65 },
  buttonText: { color: "white", fontWeight: "800" },
  switchButton: { alignItems: "center", paddingVertical: 7 },
  switchText: { color: "#1677C8", fontWeight: "700", textAlign: "center" },
  hint: { fontSize: 12, color: "#64748B", marginTop: 4, textAlign: "center" },
  error: { color: "#B91C1C", backgroundColor: "#FEF2F2", padding: 10, borderRadius: 8, fontSize: 12 },
  hospitalSection: { gap: 8 }, hospitalHint: { fontSize: 12, color: "#64748B" }, hospitalOption: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 10, padding: 12, backgroundColor: "#FFFFFF" }, hospitalSelected: { borderColor: "#1677C8", backgroundColor: "#EFF6FF" }, hospitalDimmed: { opacity: 0.45 }, hospitalName: { color: "#14243A", fontWeight: "800" }, hospitalAddress: { color: "#64748B", fontSize: 12, marginTop: 4 }, selectedBanner: { backgroundColor: "#EFF6FF", padding: 11, borderRadius: 9, flexDirection: "row", justifyContent: "space-between", gap: 8 }, selectedText: { color: "#164E86", fontWeight: "700", flex: 1 }, changeHospital: { color: "#1677C8", fontWeight: "800" }
});

function PasswordInput({ value, onChangeText, placeholder, visible, onToggle }: { value: string; onChangeText: (value: string) => void; placeholder: string; visible: boolean; onToggle: () => void }) {
  return <View style={s.passwordRow}>
    <TextInput style={[s.input, s.passwordInput]} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#91A0AE" secureTextEntry={!visible} autoCapitalize="none" />
    <Pressable onPress={onToggle} style={s.eyeButton} accessibilityRole="button" accessibilityLabel={visible ? "Hide password" : "Show password"}>
      <View style={s.eyeOuter}><View style={s.eyePupil} /></View>
      {visible ? <View style={s.eyeSlash} /> : null}
    </Pressable>
  </View>;
}
