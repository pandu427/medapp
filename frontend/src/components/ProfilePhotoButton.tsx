import { useEffect, useState } from "react";
import { Image, Platform, Pressable, StyleSheet, Text } from "react-native";
import { router } from "expo-router";
import { api } from "../services/api";
import { getAuthToken, getSuperAdminToken } from "../services/auth";

type Props = {
  name: string;
  isSuperAdmin?: boolean;
  onPress?: () => void;
};

export default function ProfilePhotoButton({ name, isSuperAdmin = false, onPress }: Props) {
  const [photoUri, setPhotoUri] = useState("");
  const [photoHeaders, setPhotoHeaders] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    async function loadPhoto() {
      try {
        const token = isSuperAdmin ? await getSuperAdminToken() : await getAuthToken();
        if (!token) return;
        const headers = { Authorization: `Bearer ${token}` };
        const path = isSuperAdmin ? "/api/super-admin/profile/photo" : "/api/v1/auth/me/photo";
        setPhotoHeaders(headers);
        if (Platform.OS === "web" && typeof window !== "undefined") {
          const response = await api.get<Blob>(path, { responseType: "blob", headers });
          objectUrl = URL.createObjectURL(response.data);
          if (active) setPhotoUri(objectUrl);
        } else if (active) {
          setPhotoUri(`${api.defaults.baseURL}${path}`);
        }
      } catch (error: any) {
        if (error?.response?.status !== 404) console.error("Could not load profile photo", error);
      }
    }
    void loadPhoto();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isSuperAdmin]);

  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "U";
  return <Pressable
    accessibilityLabel="Add or change your profile photo"
    accessibilityRole="button"
    onPress={() => {
      onPress?.();
      router.push(isSuperAdmin
        ? "/account-security?account=super-admin&editPhoto=1"
        : "/account-security?editPhoto=1");
    }}
    style={s.avatar}
  >
    {photoUri
      ? <Image source={{ uri: photoUri, headers: photoHeaders }} style={s.image} />
      : <Text style={s.initials}>{initials}</Text>}
  </Pressable>;
}

const s = StyleSheet.create({
  avatar: { width: 35, height: 35, borderRadius: 20, overflow: "hidden", backgroundColor: "#D6EEE6", alignItems: "center", justifyContent: "center" },
  image: { width: "100%", height: "100%" },
  initials: { color: "#176C64", fontWeight: "800", fontSize: 11 },
});
