import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { clearAuthToken } from "../services/auth";
import ProfilePhotoButton from "./ProfilePhotoButton";

export type PatientSidebarItem = {
  label: string;
  onPress: () => void | Promise<void>;
};

export default function PatientSidebar({
  userName,
  activeItem,
  items,
}: {
  userName: string;
  activeItem: string;
  items: PatientSidebarItem[];
}) {
  const { width } = useWindowDimensions();
  if (width < 900) return null;

  async function signOut() {
    await clearAuthToken();
    router.replace("/");
  }

  return <View style={s.sidebar}>
    <View style={s.brandMark}><Text style={s.brandGlyph}>+</Text></View>
    <Text style={s.brand}>MEDICAL{"\n"}<Text style={s.brandLight}>PATIENT CARE</Text></Text>
    <Text style={s.navCaption}>MY HEALTH</Text>
    {items.map((item) => <Pressable key={item.label} onPress={() => void item.onPress()} style={[s.navItem, activeItem === item.label && s.navItemActive]}>
      <Text style={[s.navText, activeItem === item.label && s.navTextActive]}>{item.label}</Text>
    </Pressable>)}
    <View style={s.sidebarBottom}>
      <View style={s.sidebarProfile}>
        <ProfilePhotoButton name={userName || "Patient"} />
        <View style={s.profileCopy}><Text style={s.profileName} numberOfLines={1}>{userName || "Patient"}</Text><Text style={s.profileRole}>Patient</Text></View>
      </View>
      <Pressable onPress={() => router.push("/account-security")} style={s.accountButton}><Text style={s.accountText}>Account security</Text></Pressable>
      <Pressable onPress={() => void signOut()} style={s.signOut}><Text style={s.signOutText}>Sign out</Text></Pressable>
    </View>
  </View>;
}

const s = StyleSheet.create({
  sidebar: { width: 250, flexShrink: 0, backgroundColor: "#102C35", padding: 22, paddingTop: 28 },
  brandMark: { width: 38, height: 38, borderRadius: 12, backgroundColor: "#D3F0E6", alignItems: "center", justifyContent: "center", marginBottom: 15 },
  brandGlyph: { fontSize: 25, color: "#147D72", fontWeight: "700", lineHeight: 30 },
  brand: { color: "white", fontWeight: "900", fontSize: 13, letterSpacing: 1.3, lineHeight: 19 },
  brandLight: { color: "#90B4B2", fontSize: 10, letterSpacing: 1.4 },
  navCaption: { marginTop: 36, marginBottom: 12, color: "#759397", fontSize: 10, letterSpacing: 1.5, fontWeight: "800" },
  navItem: { minHeight: 44, justifyContent: "center", paddingHorizontal: 11, paddingVertical: 8, marginBottom: 5, borderRadius: 9 },
  navItemActive: { backgroundColor: "#1D444A" },
  navText: { color: "#C2D3D0", fontSize: 12, fontWeight: "700" },
  navTextActive: { color: "white" },
  sidebarBottom: { marginTop: "auto", gap: 9 },
  sidebarProfile: { flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 12, borderBottomWidth: 1, borderColor: "#315056" },
  profileCopy: { flex: 1 },
  profileName: { color: "white", fontSize: 12, fontWeight: "800" },
  profileRole: { color: "#90B4B2", fontSize: 10, marginTop: 3 },
  accountButton: { paddingVertical: 9 },
  accountText: { color: "#D8E6E4", fontSize: 11, fontWeight: "700" },
  signOut: { backgroundColor: "#263F43", borderRadius: 9, paddingVertical: 10, paddingHorizontal: 11 },
  signOutText: { color: "white", fontSize: 11, fontWeight: "800" },
});
