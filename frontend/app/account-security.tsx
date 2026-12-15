import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { api } from "../src/services/api";
import { getAuthToken, getSuperAdminToken } from "../src/services/auth";

type Account = { full_name?: string; name?: string; email: string; role?: string; mobile?: string };
type NativeImageFile = { uri: string; name: string; type: string };
type ImageFormData = FormData & { append(name: string, value: NativeImageFile): void };

function homeForRole(role?: string) {
  if (role === "CLINIC_ADMIN" || role === "SUPER_ADMIN") return "/admin";
  if (role === "RECEPTIONIST") return "/reception";
  if (role === "DOCTOR") return "/doctor";
  if (role === "SCANNING") return "/scanning";
  if (role === "LABORATORY") return "/laboratory";
  if (role === "DELIVERY") return "/delivery";
  if (role === "STORE_MANAGER") return "/store-manager";
  return "/dashboard";
}

export default function AccountSecurityPage() {
  const { account, editPhoto } = useLocalSearchParams<{ account?: string; editPhoto?: string }>();
  const isSuperAdmin = account === "super-admin";
  const [accountDetails, setAccountDetails] = useState<Account | null>(null);
  const [photoUri, setPhotoUri] = useState("");
  const [photoHeaders, setPhotoHeaders] = useState<Record<string, string>>({});
  const [mobile, setMobile] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    async function loadAccount() {
      try {
        const token = isSuperAdmin ? await getSuperAdminToken() : await getAuthToken();
        if (!token) {
          router.replace(isSuperAdmin ? "/super-admin-login" : "/");
          return;
        }
        if (isSuperAdmin) {
          const headers = { Authorization: `Bearer ${token}` };
          const response = await api.get<Account>("/api/super-admin/profile", {
            headers,
          });
          if (active) {
            setAccountDetails(response.data);
            setMobile(response.data.mobile || "");
            setPhotoHeaders(headers);
          }
        } else {
          const headers = { Authorization: `Bearer ${token}` };
          api.defaults.headers.common.Authorization = headers.Authorization;
          const response = await api.get<Account>("/api/v1/auth/me");
          if (active) {
            setAccountDetails(response.data);
            setMobile(response.data.mobile || "");
            setPhotoHeaders(headers);
          }
        }
        try {
          const path = isSuperAdmin ? "/api/super-admin/profile/photo" : "/api/v1/auth/me/photo";
          if (Platform.OS === "web") {
            const response = await api.get<Blob>(path, {
              responseType: "blob",
              ...(isSuperAdmin ? { headers: { Authorization: `Bearer ${token}` } } : {}),
            });
            objectUrl = URL.createObjectURL(response.data);
            if (active) setPhotoUri(objectUrl);
          } else {
            setPhotoUri(`${api.defaults.baseURL}${path}`);
          }
        } catch (e: any) {
          if (e?.response?.status !== 404 && active) {
            setError(e?.response?.data?.detail || "Unable to load your profile photo.");
          }
        }
      } catch (e: any) {
        if (active) setError(e?.response?.data?.detail || "Unable to load account security settings.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadAccount();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isSuperAdmin]);

  async function uploadPhoto() {
    setError(""); setNotice("");
    setUploadingPhoto(true);
    try {
      if (Platform.OS !== "web") {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) {
          setError("Allow photo library access to choose a profile photo.");
          return;
        }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
        base64: Platform.OS === "web",
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      const contentType = asset.mimeType || "image/jpeg";
      const fileName = asset.fileName || "profile-photo.jpg";
      const form = new FormData() as ImageFormData;
      if (Platform.OS === "web") {
        if (!asset.base64) {
          setError("Could not read the selected photo. Please choose another image.");
          return;
        }
        const blob = await (await fetch(`data:${contentType};base64,${asset.base64}`)).blob();
        form.append("file", blob, fileName);
      } else {
        form.append("file", { uri: asset.uri, name: fileName, type: contentType });
      }
      const path = isSuperAdmin ? "/api/super-admin/profile/photo" : "/api/v1/auth/me/photo";
      const headers = isSuperAdmin ? photoHeaders : undefined;
      await api.post(path, form, {
        headers: { ...headers, "Content-Type": "multipart/form-data" },
      });
      setPhotoUri(asset.uri);
      setNotice("Profile photo uploaded.");
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Unable to upload your profile photo.");
    } finally {
      setUploadingPhoto(false);
    }
  }

  useEffect(() => {
    if (editPhoto === "1" && !loading) void uploadPhoto();
  }, [editPhoto, loading]);

  async function save() {
    setError(""); setNotice("");
    if (!currentPassword) { setError("Enter your current password to confirm these changes."); return; }
    const mobileChanged = mobile.trim() !== (accountDetails?.mobile || "");
    const passwordChanged = newPassword.length > 0;
    if (!mobileChanged && !passwordChanged) { setError("Update your mobile number or enter a new password."); return; }
    if (passwordChanged && newPassword.length < 10) { setError("Use a password with at least 10 characters."); return; }
    if (passwordChanged && newPassword !== confirmPassword) { setError("The new passwords do not match."); return; }
    if (mobileChanged && mobile.trim().length < 7) { setError("Enter a valid mobile number, including its country code."); return; }

    setSaving(true);
    try {
      if (mobileChanged) {
        const body = { mobile: mobile.trim(), current_password: currentPassword };
        let updatedMobile: string;
        if (isSuperAdmin) {
          const token = await getSuperAdminToken();
          if (!token) throw new Error("Your Super Admin session has expired. Sign in again.");
          const response = await api.patch("/api/super-admin/profile/mobile", body, {
            headers: { Authorization: `Bearer ${token}` },
          });
          updatedMobile = response.data.mobile;
        } else {
          const response = await api.patch("/api/v1/auth/me/mobile", body);
          updatedMobile = response.data.mobile;
        }
        setMobile(updatedMobile);
        setAccountDetails((current) => current ? { ...current, mobile: updatedMobile } : current);
      }
      if (passwordChanged) {
        const body = { current_password: currentPassword, new_password: newPassword };
        if (isSuperAdmin) {
          const token = await getSuperAdminToken();
          if (!token) throw new Error("Your Super Admin session has expired. Sign in again.");
          await api.post("/api/super-admin/password/change", body, {
            headers: { Authorization: `Bearer ${token}` },
          });
        } else {
          await api.post("/api/v1/auth/password/change", body);
        }
      }
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      setNotice(passwordChanged
        ? mobileChanged ? "Mobile number and password updated." : "Password updated."
        : "Mobile number updated.");
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Unable to update account security settings.");
    } finally { setSaving(false); }
  }

  return <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <View style={s.card}>
      <Pressable onPress={() => router.replace(isSuperAdmin ? "/super-admin" : homeForRole(accountDetails?.role))} style={s.back}>
        <Text style={s.backText}>‹  Back to dashboard</Text>
      </Pressable>
      <Text style={s.kicker}>ACCOUNT SECURITY</Text>
      <Text style={s.title}>Password & recovery</Text>
      {accountDetails ? <Text style={s.subtitle}>{accountDetails.full_name || accountDetails.name} · {accountDetails.email}</Text> : null}
      {loading ? <ActivityIndicator color="#147D72" /> : <>
        <Text style={s.section}>Profile photo</Text>
        <Text style={s.help}>Choose a square JPEG, PNG, or WebP photo up to 5 MB.</Text>
        <Pressable onPress={() => void uploadPhoto()} disabled={uploadingPhoto} style={[s.photoPicker, uploadingPhoto && s.disabled]}>
          <View style={s.avatar}>
            {photoUri ? <Image source={{ uri: photoUri, headers: photoHeaders }} style={s.avatarImage} /> : <Text style={s.avatarInitials}>
              {(accountDetails?.full_name || accountDetails?.name || "U").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}
            </Text>}
          </View>
          <Text style={s.photoAction}>{uploadingPhoto ? "Uploading photo…" : "Tap to choose and upload a photo"}</Text>
        </Pressable>
        <Text style={s.section}>Mobile recovery number</Text>
        <Text style={s.help}>Add a number that can receive SMS. Include the country code, for example +91 98765 43210.</Text>
        <TextInput value={mobile} onChangeText={setMobile} keyboardType="phone-pad" autoComplete="tel" placeholder="+91 98765 43210" style={s.input} />
        <Text style={s.section}>Change password</Text>
        <Text style={s.help}>You can replace a temporary password here. Leave the new-password fields blank if you only want to update your mobile number.</Text>
        <TextInput value={currentPassword} onChangeText={setCurrentPassword} secureTextEntry autoCapitalize="none" placeholder="Current password" style={s.input} />
        <TextInput value={newPassword} onChangeText={setNewPassword} secureTextEntry autoCapitalize="none" placeholder="New password (at least 10 characters)" style={s.input} />
        <TextInput value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry autoCapitalize="none" placeholder="Confirm new password" style={s.input} />
        {error ? <Text style={s.error}>{error}</Text> : null}
        {notice ? <Text style={s.notice}>{notice}</Text> : null}
        <Pressable disabled={saving} onPress={() => void save()} style={[s.button, saving && s.disabled]}>
          {saving ? <ActivityIndicator color="white" /> : <Text style={s.buttonText}>Save security settings</Text>}
        </Pressable>
      </>}
    </View>
  </ScrollView>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#F4F7F8" },
  content: { flexGrow: 1, width: "100%", maxWidth: 620, alignSelf: "center", justifyContent: "center", padding: 20 },
  card: { backgroundColor: "white", borderWidth: 1, borderColor: "#E5ECEA", borderRadius: 16, padding: 22, gap: 12 },
  back: { alignSelf: "flex-start", paddingVertical: 6 },
  backText: { color: "#35615D", fontWeight: "800", fontSize: 12 },
  kicker: { color: "#147D72", fontSize: 10, fontWeight: "900", letterSpacing: 1.2, marginTop: 4 },
  title: { color: "#19363D", fontSize: 25, fontWeight: "900" },
  subtitle: { color: "#748688", fontSize: 12 },
  photoPicker: { alignSelf: "flex-start", alignItems: "center", gap: 8, paddingVertical: 5 },
  avatar: { width: 92, height: 92, borderRadius: 46, overflow: "hidden", backgroundColor: "#E1F1EC", alignItems: "center", justifyContent: "center" },
  avatarImage: { width: "100%", height: "100%" },
  avatarInitials: { color: "#176C64", fontSize: 24, fontWeight: "900" },
  photoAction: { color: "#147D72", fontSize: 11, fontWeight: "800" },
  section: { color: "#29464A", fontSize: 13, fontWeight: "900", marginTop: 8 },
  help: { color: "#748688", fontSize: 11, lineHeight: 16 },
  input: { borderWidth: 1, borderColor: "#DCE5E3", borderRadius: 9, paddingHorizontal: 12, paddingVertical: 11, color: "#19363D" },
  button: { minHeight: 44, backgroundColor: "#147D72", borderRadius: 9, alignItems: "center", justifyContent: "center", padding: 12, marginTop: 3 },
  buttonText: { color: "white", fontWeight: "900", fontSize: 12 },
  disabled: { opacity: 0.6 },
  error: { color: "#9C3530", backgroundColor: "#FCE9E7", borderRadius: 8, padding: 10, fontSize: 11 },
  notice: { color: "#28704C", backgroundColor: "#E1F4EB", borderRadius: 8, padding: 10, fontSize: 11 },
});
