import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { clearAuthToken } from "../services/auth";
import ProfilePhotoButton from "./ProfilePhotoButton";

export type MobileRoleMenuItem = {
  label: string;
  onPress: () => void | Promise<void>;
};

type Props = {
  roleLabel: string;
  userName?: string;
  items: MobileRoleMenuItem[];
  signOutLabel?: string;
  onSignOut?: () => void | Promise<void>;
};

export default function MobileRoleMenu({ roleLabel, userName, items, signOutLabel = "Sign out", onSignOut }: Props) {
  const { width } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const accountSecurityRoute = roleLabel.toLowerCase().includes("super admin")
    ? "/account-security?account=super-admin"
    : "/account-security";

  if (width >= 900) return null;

  async function signOut() {
    setOpen(false);
    if (onSignOut) {
      await onSignOut();
      return;
    }
    await clearAuthToken();
    router.replace("/");
  }

  return <>
    <Pressable accessibilityLabel={`Open ${roleLabel} menu`} accessibilityRole="button" onPress={() => setOpen(true)} style={s.button}>
      <Text style={s.buttonText}>☰</Text>
    </Pressable>
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={s.overlay}>
        <Pressable accessibilityLabel={`Close ${roleLabel} menu`} style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
        <View style={s.drawer}>
          <View style={s.heading}>
            <ProfilePhotoButton
              name={userName || roleLabel}
              isSuperAdmin={roleLabel.toLowerCase().includes("super admin")}
              onPress={() => setOpen(false)}
            />
            <View style={s.identity}>
              <Text style={s.role}>{roleLabel}</Text>
              {userName ? <Text style={s.userName} numberOfLines={1}>{userName}</Text> : null}
            </View>
            <Pressable accessibilityLabel="Close menu" onPress={() => setOpen(false)} style={s.closeButton}><Text style={s.closeText}>×</Text></Pressable>
          </View>
          <ScrollView style={s.itemList} contentContainerStyle={s.items}>
            <Pressable onPress={() => { setOpen(false); router.push(accountSecurityRoute); }} style={s.item}>
              <Text style={s.itemText}>Account security</Text>
              <Text style={s.itemArrow}>›</Text>
            </Pressable>
            {items.map((item) => <Pressable key={item.label} onPress={async () => { setOpen(false); await item.onPress(); }} style={s.item}>
              <Text style={s.itemText}>{item.label}</Text>
              <Text style={s.itemArrow}>›</Text>
            </Pressable>)}
          </ScrollView>
          <Pressable onPress={() => void signOut()} style={s.signOut}>
            <Text style={s.signOutText}>{signOutLabel}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  </>;
}

const s = StyleSheet.create({
  button: { width: 42, height: 42, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "white", borderWidth: 1, borderColor: "#D8E1E1" },
  buttonText: { color: "#147D72", fontSize: 21, fontWeight: "800" },
  overlay: { flex: 1, flexDirection: "row", justifyContent: "flex-end", backgroundColor: "rgba(12, 31, 35, 0.48)" },
  drawer: { width: "82%", maxWidth: 360, height: "100%", backgroundColor: "#102C35", padding: 22, paddingTop: 32, elevation: 12 },
  heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingBottom: 20, borderBottomWidth: 1, borderColor: "#315056" },
  identity: { flex: 1 },
  role: { color: "#90B4B2", fontSize: 10, fontWeight: "800", letterSpacing: 1.2, textTransform: "uppercase" },
  userName: { color: "white", fontSize: 15, fontWeight: "800", marginTop: 5 },
  closeButton: { width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 9, backgroundColor: "#1D444A" },
  closeText: { color: "white", fontSize: 24, lineHeight: 27 },
  itemList: { flex: 1 },
  items: { paddingVertical: 18, gap: 6 },
  item: { minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, borderRadius: 9, backgroundColor: "#1D444A" },
  itemText: { color: "#D8E6E4", fontSize: 13, fontWeight: "700" },
  itemArrow: { color: "#90B4B2", fontSize: 21 },
  signOut: { marginTop: "auto", paddingVertical: 12, paddingHorizontal: 12, borderRadius: 9, backgroundColor: "#263F43" },
  signOutText: { color: "white", fontSize: 12, fontWeight: "800" },
});
