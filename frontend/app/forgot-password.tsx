import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "../src/services/api";

export default function ForgotPasswordPage() {
  const { account } = useLocalSearchParams<{ account?: string }>();
  const isSuperAdmin = account === "super-admin";
  const prefix = isSuperAdmin ? "/api/super-admin" : "/api/v1/auth";
  const loginRoute = isSuperAdmin ? "/super-admin-login" : "/";
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [codeRequested, setCodeRequested] = useState(false);
  const [resetToken, setResetToken] = useState("");
  const [completed, setCompleted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function requestCode() {
    setError(""); setNotice("");
    if (!email.trim() || !mobile.trim()) { setError("Enter the account email and mobile number."); return; }
    setBusy(true);
    try {
      const { data } = await api.post(`${prefix}/password-reset/request`, {
        email: email.trim().toLowerCase(),
        mobile: mobile.trim(),
      });
      setCodeRequested(true);
      setResetToken("");
      setCode("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice(data.message || "If the account matches, a recovery code has been sent by SMS.");
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to request a recovery code.");
    } finally { setBusy(false); }
  }

  async function verifyCode() {
    setError(""); setNotice("");
    if (!/^\d{6}$/.test(code.trim())) { setError("Enter the six-digit SMS code."); return; }
    setBusy(true);
    try {
      const { data } = await api.post(`${prefix}/password-reset/verify`, {
        email: email.trim().toLowerCase(),
        mobile: mobile.trim(),
        code: code.trim(),
      });
      setResetToken(data.reset_token);
      setNotice("Code verified. Create your new password.");
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to verify the recovery code.");
    } finally { setBusy(false); }
  }

  async function resetPassword() {
    setError(""); setNotice("");
    if (newPassword.length < 10) { setError("Use a password with at least 10 characters."); return; }
    if (newPassword !== confirmPassword) { setError("The new passwords do not match."); return; }
    setBusy(true);
    try {
      const { data } = await api.post(`${prefix}/password-reset/confirm`, {
        reset_token: resetToken,
        new_password: newPassword,
      });
      setCompleted(true);
      setNotice(data.message || "Password reset successfully. You can now sign in.");
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to reset the password.");
    } finally { setBusy(false); }
  }

  return <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <View style={s.card}>
      <Pressable onPress={() => router.replace(loginRoute)} style={s.back}><Text style={s.backText}>‹  Back to sign in</Text></Pressable>
      <Text style={s.kicker}>ACCOUNT RECOVERY</Text>
      <Text style={s.title}>Forgot password?</Text>
      <Text style={s.subtitle}>We’ll send a one-time code to the mobile number saved on your account.</Text>
      <Text style={s.label}>Account email</Text>
      <TextInput value={email} onChangeText={setEmail} editable={!codeRequested} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" placeholder="you@example.com" style={s.input} />
      <Text style={s.label}>Mobile number</Text>
      <TextInput value={mobile} onChangeText={setMobile} editable={!codeRequested} keyboardType="phone-pad" autoComplete="tel" placeholder="+91 98765 43210" style={s.input} />
      {codeRequested && !resetToken && !completed ? <>
        <Text style={s.label}>Six-digit SMS code</Text>
        <TextInput value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} placeholder="123456" style={s.input} />
      </> : null}
      {resetToken && !completed ? <>
        <Text style={s.label}>New password</Text>
        <TextInput value={newPassword} onChangeText={setNewPassword} secureTextEntry autoCapitalize="none" placeholder="At least 10 characters" style={s.input} />
        <Text style={s.label}>Confirm new password</Text>
        <TextInput value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry autoCapitalize="none" placeholder="Enter the new password again" style={s.input} />
      </> : null}
      {error ? <Text style={s.error}>{error}</Text> : null}
      {notice ? <Text style={s.notice}>{notice}</Text> : null}
      {!completed ? <Pressable disabled={busy} onPress={() => void (codeRequested ? resetToken ? resetPassword() : verifyCode() : requestCode())} style={[s.button, busy && s.disabled]}>
        {busy ? <ActivityIndicator color="white" /> : <Text style={s.buttonText}>{codeRequested ? resetToken ? "Reset password" : "Verify code" : "Send SMS code"}</Text>}
      </Pressable> : <Pressable onPress={() => router.replace(loginRoute)} style={s.button}><Text style={s.buttonText}>Return to sign in</Text></Pressable>}
      {codeRequested && !resetToken && !completed ? <Pressable disabled={busy} onPress={() => void requestCode()} style={s.resend}><Text style={s.resendText}>Send another code</Text></Pressable> : null}
    </View>
  </ScrollView>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#F4F7F8" },
  content: { flexGrow: 1, width: "100%", maxWidth: 520, alignSelf: "center", justifyContent: "center", padding: 20 },
  card: { backgroundColor: "white", borderWidth: 1, borderColor: "#E5ECEA", borderRadius: 16, padding: 22, gap: 11 },
  back: { alignSelf: "flex-start", paddingVertical: 6 },
  backText: { color: "#35615D", fontWeight: "800", fontSize: 12 },
  kicker: { color: "#147D72", fontSize: 10, fontWeight: "900", letterSpacing: 1.2, marginTop: 4 },
  title: { color: "#19363D", fontSize: 25, fontWeight: "900" },
  subtitle: { color: "#748688", fontSize: 12, lineHeight: 17 },
  label: { color: "#29464A", fontSize: 11, fontWeight: "800", marginTop: 3 },
  input: { borderWidth: 1, borderColor: "#DCE5E3", borderRadius: 9, paddingHorizontal: 12, paddingVertical: 11, color: "#19363D" },
  button: { minHeight: 44, backgroundColor: "#147D72", borderRadius: 9, alignItems: "center", justifyContent: "center", padding: 12, marginTop: 4 },
  buttonText: { color: "white", fontWeight: "900", fontSize: 12 },
  disabled: { opacity: 0.6 },
  resend: { alignSelf: "center", padding: 7 },
  resendText: { color: "#147D72", fontSize: 11, fontWeight: "800" },
  error: { color: "#9C3530", backgroundColor: "#FCE9E7", borderRadius: 8, padding: 10, fontSize: 11 },
  notice: { color: "#28704C", backgroundColor: "#E1F4EB", borderRadius: 8, padding: 10, fontSize: 11 },
});
