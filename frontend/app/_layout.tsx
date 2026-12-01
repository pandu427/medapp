import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaView, StyleSheet } from "react-native";

export default function RootLayout() {
  return <SafeAreaView style={styles.safeArea}>
    <StatusBar style="dark" />
    <Stack initialRouteName="index" screenOptions={{ headerShown: false }} />
  </SafeAreaView>;
}

const styles = StyleSheet.create({ safeArea: { flex: 1, backgroundColor: "#F5F7F8" } });
