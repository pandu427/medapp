import { StyleSheet, Text, View } from "react-native";

type BrandLogoProps = {
  title?: string;
  subtitle?: string;
};

export function BrandLogo({ title = "MEDICAL MANAGEMENT", subtitle = "CARE WORKSPACE" }: BrandLogoProps) {
  return (
    <View style={styles.row} accessibilityLabel={`${title}, ${subtitle}`} accessible>
      <View style={styles.mark}>
        <View style={styles.crossVertical} />
        <View style={styles.crossHorizontal} />
      </View>
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 11, marginBottom: 4 },
  mark: { width: 42, height: 42, borderRadius: 13, backgroundColor: "#E4F3EF", alignItems: "center", justifyContent: "center" },
  crossVertical: { position: "absolute", width: 6, height: 22, borderRadius: 3, backgroundColor: "#147D72" },
  crossHorizontal: { position: "absolute", width: 22, height: 6, borderRadius: 3, backgroundColor: "#147D72" },
  copy: { gap: 3 },
  title: { color: "#1677C8", fontSize: 12, fontWeight: "900", letterSpacing: 1 },
  subtitle: { color: "#71868A", fontSize: 9, fontWeight: "800", letterSpacing: 1.2 },
});
