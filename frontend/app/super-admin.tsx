import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { api } from "../src/services/api";
import { clearSuperAdminToken, getSuperAdminToken } from "../src/services/auth";
import MobileRoleMenu from "../src/components/MobileRoleMenu";
import ProfilePhotoButton from "../src/components/ProfilePhotoButton";

type Hospital = {
  id: number;
  hospital_name: string;
  hospital_code: string;
  location?: string;
  status: "ACTIVE" | "INACTIVE";
  created_at?: string | null;
  updated_at?: string | null;
};
type HospitalOverview = { patients: number; active_staff: number; appointments: number; orders: number; invoices: number };
type HospitalUser = { id: number; full_name: string; email: string; role: string; is_active: boolean };
const hospitalRoles = ["CLINIC_ADMIN", "DOCTOR", "RECEPTIONIST", "SCANNING", "LABORATORY", "DELIVERY"];

const apiMessage = (error: any, fallback: string) => {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((item) => item?.msg).filter(Boolean).join("; ") || fallback;
  return error?.request ? `Could not reach the server at ${api.defaults.baseURL}. Check that the backend is running.` : fallback;
};

export default function SuperAdminPage() {
  const { width } = useWindowDimensions();
  const compact = width < 900;
  const [token, setToken] = useState<string | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [hospitalName, setHospitalName] = useState("");
  const [hospitalLocation, setHospitalLocation] = useState("");
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [selected, setSelected] = useState<Hospital | null>(null);
  const [overview, setOverview] = useState<HospitalOverview | null>(null);
  const [hospitalUsers, setHospitalUsers] = useState<HospitalUser[]>([]);
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState("CLINIC_ADMIN");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const requestConfig = useCallback((accessToken: string) => ({ headers: { Authorization: `Bearer ${accessToken}` } }), []);

  const loadHospitals = useCallback(async (accessToken: string) => {
    setLoading(true);
    setError("");
    try {
      const response = await api.get("/api/super-admin/hospitals", requestConfig(accessToken));
      setHospitals(response.data.data ?? []);
    } catch (e: any) {
      if (e?.response?.status === 401) {
        await clearSuperAdminToken();
        setToken(null);
        setHospitals([]);
        router.replace("/super-admin-login");
      } else setError(apiMessage(e, "Unable to load registered hospitals."));
    } finally { setLoading(false); }
  }, [requestConfig]);

  useEffect(() => {
    void getSuperAdminToken().then((saved) => {
      if (saved) { setToken(saved); void loadHospitals(saved); }
      else router.replace("/super-admin-login");
      setAuthChecking(false);
    });
  }, [loadHospitals]);

  const activeCount = useMemo(() => hospitals.filter((hospital) => hospital.status === "ACTIVE").length, [hospitals]);

  async function registerHospital() {
    const name = hospitalName.trim();
    if (name.length < 2) { setError("Enter a hospital name with at least 2 characters."); return; }
    if (!token) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await api.post("/api/super-admin/hospitals", { hospital_name: name, location: hospitalLocation.trim() }, requestConfig(token));
      const hospital = response.data.data as Hospital;
      setHospitalName("");
      setHospitalLocation("");
      setNotice(`${hospital.hospital_name} was registered successfully.`);
      await loadHospitals(token);
      await openDetails(hospital);
    } catch (e: any) { setError(apiMessage(e, "Unable to register this hospital.")); }
    finally { setBusy(false); }
  }

  async function toggleStatus(hospital: Hospital) {
    if (!token) return;
    const status = hospital.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await api.patch(`/api/super-admin/hospitals/${hospital.id}/status`, { status }, requestConfig(token));
      const updated = response.data.data as Hospital;
      setHospitals((current) => current.map((item) => item.id === updated.id ? updated : item));
      setSelected((current) => current?.id === updated.id ? updated : current);
      setNotice(`${updated.hospital_name} is now ${updated.status.toLowerCase()}.`);
    } catch (e: any) { setError(apiMessage(e, "Unable to update hospital status.")); }
    finally { setBusy(false); }
  }

  async function openDetails(hospital: Hospital) {
    if (!token) return;
    setError("");
    try {
      const [details, stats, users] = await Promise.all([
        api.get(`/api/super-admin/hospitals/${hospital.id}`, requestConfig(token)),
        api.get(`/api/super-admin/hospitals/${hospital.id}/overview`, requestConfig(token)),
        api.get(`/api/super-admin/hospitals/${hospital.id}/users`, requestConfig(token)),
      ]);
      setSelected(details.data.data as Hospital);
      setOverview(stats.data as HospitalOverview);
      setHospitalUsers(users.data as HospitalUser[]);
    } catch (e: any) { setError(apiMessage(e, "Unable to load hospital details.")); }
  }

  async function createHospitalAdmin() {
    if (!token || !selected) return;
    if (!adminName.trim() || !adminEmail.trim() || adminPassword.length < 10) {
      setError("Enter the admin name, email, and a password with at least 10 characters."); return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      await api.post(`/api/super-admin/hospitals/${selected.id}/users`, {
        full_name: adminName.trim(), email: adminEmail.trim().toLowerCase(), password: adminPassword, role: newUserRole,
      }, requestConfig(token));
      setAdminName(""); setAdminEmail(""); setAdminPassword("");
      setNotice(`${newUserRole.replaceAll("_", " ")} account created for ${selected.hospital_name}.`);
      await openDetails(selected);
    } catch (e: any) { setError(apiMessage(e, "Unable to create this hospital admin.")); }
    finally { setBusy(false); }
  }

  async function toggleHospitalUser(user: HospitalUser) {
    if (!token || !selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api.patch(`/api/super-admin/hospitals/${selected.id}/users/${user.id}`, { is_active: !user.is_active }, requestConfig(token));
      setNotice(`${user.full_name}'s account was ${user.is_active ? "deactivated" : "activated"}.`);
      await openDetails(selected);
    } catch (e: any) { setError(apiMessage(e, "Unable to update this hospital user.")); }
    finally { setBusy(false); }
  }

  async function signOut() {
    await clearSuperAdminToken();
    setToken(null); setHospitals([]); setSelected(null); setError(""); setNotice("");
    router.replace("/super-admin-login");
  }

  if (authChecking || !token) return <View style={s.authLoading}><ActivityIndicator color="#1769AA" /></View>;

  return <ScrollView style={{ flex: 1 }} contentContainerStyle={s.page} nestedScrollEnabled showsVerticalScrollIndicator>
    <View style={[s.shell, compact && s.shellCompact]}>
      <View style={[s.header, compact && s.headerCompact]}>
        <View><Text style={s.eyebrow}>MEDICAL MANAGEMENT</Text><Text style={s.title}>Hospital network</Text><Text style={s.muted}>Manage hospital registration and access.</Text></View>
        <View style={s.headerActions}><MobileRoleMenu roleLabel="Super admin" items={[{ label: "Hospital network", onPress: () => undefined }]} onSignOut={signOut} />{!compact && <><ProfilePhotoButton name="Super Admin" isSuperAdmin /><Pressable style={s.signOutButton} onPress={() => router.push("/account-security?account=super-admin")}><Text style={s.signOutText}>Account security</Text></Pressable><Pressable style={s.signOutButton} onPress={() => void signOut()}><Text style={s.signOutText}>Sign out</Text></Pressable></>}</View>
      </View>

      <View style={[s.statsRow, compact && s.statsColumn]}>
        <View style={[s.statCard, compact && s.statWide]}><Text style={s.statLabel}>REGISTERED HOSPITALS</Text><Text style={s.statValue}>{hospitals.length}</Text></View>
        <View style={[s.statCard, compact && s.statWide]}><Text style={s.statLabel}>ACTIVE HOSPITALS</Text><Text style={s.statValue}>{activeCount}</Text></View>
        <View style={[s.statCard, compact && s.statWide]}><Text style={s.statLabel}>INACTIVE HOSPITALS</Text><Text style={s.statValue}>{hospitals.length - activeCount}</Text></View>
      </View>

      <View style={[s.contentRow, compact && s.contentColumn]}>
        <View style={[s.panel, s.listPanel, compact && s.panelWide]}>
          <View style={s.panelHeading}><View><Text style={s.panelTitle}>Registered hospitals</Text><Text style={s.muted}>Select a hospital to view its details.</Text></View><Pressable onPress={() => token && void loadHospitals(token)}><Text style={s.link}>Refresh</Text></Pressable></View>
          {loading ? <ActivityIndicator color="#1769AA" style={s.loader} /> : hospitals.length === 0 ? <Text style={s.empty}>No hospitals registered yet.</Text> : hospitals.map((hospital) => <Pressable key={hospital.id} onPress={() => void openDetails(hospital)} style={[s.hospitalRow, selected?.id === hospital.id && s.hospitalRowSelected]}>
            <View style={s.hospitalInfo}><Text style={s.hospitalName}>{hospital.hospital_name}</Text><Text style={s.hospitalCode}>{hospital.hospital_code}</Text><Text style={s.hospitalLocation}>Location: {hospital.location || "Not provided"}</Text></View>
            <View style={[s.badge, hospital.status === "ACTIVE" ? s.activeBadge : s.inactiveBadge]}><Text style={[s.badgeText, hospital.status === "ACTIVE" ? s.activeText : s.inactiveText]}>{hospital.status}</Text></View>
          </Pressable>)}
        </View>

        <View style={[s.rightColumn, compact && s.rightColumnCompact]}>
          <View style={s.panel}>
            <Text style={s.panelTitle}>Register a hospital</Text>
            <Text style={s.muted}>New hospitals are active immediately.</Text>
            <Text style={s.label}>Hospital name</Text>
            <TextInput style={s.input} value={hospitalName} onChangeText={setHospitalName} placeholder="e.g. Apollo Hospital" placeholderTextColor="#8B98A8" onSubmitEditing={() => void registerHospital()} />
            <Text style={s.label}>Location</Text>
            <TextInput style={s.input} value={hospitalLocation} onChangeText={setHospitalLocation} placeholder="City, state or full address" placeholderTextColor="#8B98A8" maxLength={255} returnKeyType="done" onSubmitEditing={() => void registerHospital()} />
            <Pressable style={[s.primaryButton, busy && s.disabled]} onPress={() => void registerHospital()} disabled={busy}>
              <Text style={s.primaryButtonText}>{busy ? "Please wait…" : "Register hospital"}</Text>
            </Pressable>
          </View>
          {selected ? <View style={s.panel}>
            <Text style={s.panelTitle}>Hospital details</Text>
            <Text style={s.detailName}>{selected.hospital_name}</Text>
            <Detail label="Hospital code" value={selected.hospital_code} />
            <Detail label="Location" value={selected.location || "Not provided"} />
            <Detail label="Status" value={selected.status} />
            <Detail label="Registered" value={selected.created_at ? new Date(selected.created_at).toLocaleDateString() : "—"} />
            <Pressable style={[s.secondaryButton, selected.status === "ACTIVE" && s.dangerButton]} onPress={() => void toggleStatus(selected)} disabled={busy}>
              <Text style={[s.secondaryButtonText, selected.status === "ACTIVE" && s.dangerText]}>{selected.status === "ACTIVE" ? "Deactivate hospital" : "Activate hospital"}</Text>
            </Pressable>
            {overview ? <View style={s.metricsGrid}>
              <MiniMetric label="Patients" value={overview.patients} />
              <MiniMetric label="Active staff" value={overview.active_staff} />
              <MiniMetric label="Appointments" value={overview.appointments} />
              <MiniMetric label="Orders" value={overview.orders} />
              <MiniMetric label="Invoices" value={overview.invoices} />
            </View> : null}
            <Text style={[s.panelTitle, s.usersHeading]}>Hospital users</Text>
            {hospitalUsers.length ? hospitalUsers.map((user) => <View style={s.userRow} key={user.id}>
              <View style={s.userIdentity}><Text style={s.userName}>{user.full_name}</Text><Text style={s.userEmail}>{user.email}</Text></View>
              <View style={s.userControls}><Text style={s.userRole}>{user.role.replaceAll("_", " ")}</Text><Pressable disabled={busy} onPress={() => void toggleHospitalUser(user)}><Text style={[s.userAction, !user.is_active && s.userActionActivate]}>{user.is_active ? "Deactivate" : "Activate"}</Text></Pressable></View>
            </View>) : <Text style={s.muted}>No user accounts at this hospital yet.</Text>}
            {selected.status === "ACTIVE" ? <>
              <Text style={[s.panelTitle, s.usersHeading]}>Create hospital user</Text>
              <Text style={s.label}>Role</Text>
              <View style={s.roleOptions}>{hospitalRoles.map((role) => <Pressable key={role} onPress={() => setNewUserRole(role)} style={[s.roleOption, newUserRole === role && s.roleOptionSelected]}><Text style={[s.roleOptionText, newUserRole === role && s.roleOptionTextSelected]}>{role.replaceAll("_", " ")}</Text></Pressable>)}</View>
              <Text style={s.label}>Full name</Text>
              <TextInput style={s.input} value={adminName} onChangeText={setAdminName} placeholder="Full name" placeholderTextColor="#8B98A8" />
              <Text style={s.label}>Admin email</Text>
              <TextInput style={s.input} value={adminEmail} onChangeText={setAdminEmail} autoCapitalize="none" keyboardType="email-address" placeholder="admin@hospital.com" placeholderTextColor="#8B98A8" />
              <Text style={s.label}>Temporary password</Text>
              <TextInput style={s.input} value={adminPassword} onChangeText={setAdminPassword} secureTextEntry placeholder="At least 10 characters" placeholderTextColor="#8B98A8" />
              <Pressable style={[s.primaryButton, busy && s.disabled]} onPress={() => void createHospitalAdmin()} disabled={busy}><Text style={s.primaryButtonText}>Create {newUserRole === "CLINIC_ADMIN" ? "hospital admin" : "user"}</Text></Pressable>
            </> : null}
          </View> : null}
        </View>
      </View>
      {error ? <Text style={s.error}>{error}</Text> : null}
      {notice ? <Text style={s.notice}>{notice}</Text> : null}
    </View>
  </ScrollView>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <View style={s.detailRow}><Text style={s.detailLabel}>{label}</Text><Text style={s.detailValue}>{value}</Text></View>;
}

function MiniMetric({ label, value }: { label: string; value: number }) {
  return <View style={s.miniMetric}><Text style={s.miniMetricValue}>{value}</Text><Text style={s.miniMetricLabel}>{label}</Text></View>;
}

const s = StyleSheet.create({
  page: { flexGrow: 1, backgroundColor: "#F3F6FA", alignItems: "center", padding: 16 },
  shell: { width: "100%", maxWidth: 1180, gap: 20 },
  shellCompact: { gap: 14 },
  authLoading: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: "#F3F6FA" },
  eyebrow: { color: "#1769AA", fontSize: 11, fontWeight: "900", letterSpacing: 1.2 },
  title: { color: "#172B45", fontSize: 30, fontWeight: "900", marginTop: 3 },
  muted: { color: "#6B7B8E", fontSize: 13, marginTop: 4 },
  header: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 14 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  headerCompact: { alignItems: "flex-start" },
  signOutButton: { borderRadius: 9, paddingVertical: 10, paddingHorizontal: 15, borderWidth: 1, borderColor: "#D5DEE8", backgroundColor: "#FFFFFF" },
  signOutText: { fontWeight: "800", color: "#40546C" },
  statsRow: { flexDirection: "row", gap: 14 },
  statsColumn: { flexDirection: "column" },
  statCard: { flex: 1, padding: 20, borderRadius: 14, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E1E8F0" },
  statWide: { flex: 0 },
  statLabel: { color: "#78889B", fontWeight: "800", fontSize: 10, letterSpacing: 0.8 },
  statValue: { color: "#172B45", fontSize: 28, fontWeight: "900", marginTop: 8 },
  contentRow: { flexDirection: "row", alignItems: "flex-start", gap: 16 },
  contentColumn: { flexDirection: "column" },
  panel: { padding: 20, borderRadius: 14, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E1E8F0", gap: 10 },
  panelWide: { width: "100%" },
  listPanel: { flex: 1.3, minWidth: 0 },
  rightColumn: { flex: 0.9, minWidth: 300, gap: 16 },
  rightColumnCompact: { width: "100%", minWidth: 0 },
  panelHeading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 4 },
  panelTitle: { color: "#172B45", fontSize: 17, fontWeight: "900" },
  label: { color: "#34485F", fontWeight: "800", fontSize: 12, marginTop: 5 },
  input: { borderWidth: 1, borderColor: "#D6DFE9", borderRadius: 9, paddingHorizontal: 12, paddingVertical: 12, color: "#172B45", backgroundColor: "#FFFFFF" },
  primaryButton: { backgroundColor: "#1769AA", borderRadius: 9, padding: 13, alignItems: "center", marginTop: 4 },
  primaryButtonText: { color: "#FFFFFF", fontWeight: "900" },
  disabled: { opacity: 0.65 },
  link: { color: "#1769AA", fontWeight: "800", fontSize: 13 },
  hospitalRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12, borderWidth: 1, borderColor: "#E7ECF2", borderRadius: 10, padding: 13, marginTop: 7, backgroundColor: "#FFFFFF" },
  hospitalRowSelected: { borderColor: "#75A9D5", backgroundColor: "#F5FAFF" },
  hospitalInfo: { flex: 1 },
  hospitalName: { color: "#1D314A", fontWeight: "800", fontSize: 14 },
  hospitalCode: { color: "#7B8999", fontSize: 11, marginTop: 4 },
  hospitalLocation: { color: "#52677F", fontSize: 11, marginTop: 4 },
  badge: { borderRadius: 99, paddingHorizontal: 9, paddingVertical: 5 },
  activeBadge: { backgroundColor: "#E8F7EE" },
  inactiveBadge: { backgroundColor: "#FFF1E8" },
  badgeText: { fontSize: 10, fontWeight: "900" },
  activeText: { color: "#247044" },
  inactiveText: { color: "#A7501F" },
  empty: { color: "#75859A", textAlign: "center", padding: 22 },
  loader: { padding: 25 },
  detailName: { color: "#1D314A", fontWeight: "900", fontSize: 16, marginVertical: 3 },
  detailRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#EEF1F5" },
  detailLabel: { color: "#7A899A", fontSize: 12 },
  detailValue: { color: "#34485F", fontSize: 12, fontWeight: "800" },
  metricsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 5 },
  miniMetric: { minWidth: "30%", flexGrow: 1, backgroundColor: "#F5F8FB", borderRadius: 8, padding: 10 },
  miniMetricValue: { color: "#172B45", fontSize: 18, fontWeight: "900" },
  miniMetricLabel: { color: "#75859A", fontSize: 10, marginTop: 2 },
  usersHeading: { marginTop: 8 },
  userRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#EEF1F5" },
  userIdentity: { flex: 1 },
  userName: { color: "#34485F", fontWeight: "800", fontSize: 12 },
  userEmail: { color: "#7A899A", fontSize: 10, marginTop: 3 },
  userRole: { color: "#1769AA", fontWeight: "800", fontSize: 9, textAlign: "right" },
  userControls: { alignItems: "flex-end", gap: 5 },
  userAction: { color: "#A7501F", fontWeight: "800", fontSize: 9 },
  userActionActivate: { color: "#247044" },
  roleOptions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  roleOption: { borderWidth: 1, borderColor: "#D7E0E9", borderRadius: 99, paddingHorizontal: 9, paddingVertical: 6, backgroundColor: "#FFFFFF" },
  roleOptionSelected: { backgroundColor: "#EAF4FC", borderColor: "#75A9D5" },
  roleOptionText: { color: "#62748A", fontSize: 9, fontWeight: "800" },
  roleOptionTextSelected: { color: "#1769AA" },
  secondaryButton: { borderRadius: 9, borderWidth: 1, borderColor: "#A8C8E2", padding: 12, alignItems: "center", backgroundColor: "#F4FAFF", marginTop: 5 },
  secondaryButtonText: { color: "#1769AA", fontWeight: "900" },
  dangerButton: { borderColor: "#F0C7BD", backgroundColor: "#FFF7F5" },
  dangerText: { color: "#B34832" },
  error: { color: "#9B2C20", backgroundColor: "#FFF0EE", borderRadius: 9, padding: 11, fontSize: 12 },
  notice: { color: "#22633D", backgroundColor: "#EAF7EE", borderRadius: 9, padding: 11, fontSize: 12 },
});
