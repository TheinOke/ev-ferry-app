import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import MapView from 'react-native-maps';

const apiUrl = process.env.EXPO_PUBLIC_API_URL;
const previewRegion = {
  latitude: 16.8409,
  longitude: 96.1735,
  latitudeDelta: 0.08,
  longitudeDelta: 0.08,
};

export default function App() {
  const [health, setHealth] = useState(apiUrl ? 'Checking API' : 'API address is missing');

  useEffect(() => {
    if (!apiUrl) return;
    void fetch(`${apiUrl}/health`)
      .then((response) => setHealth(response.ok ? 'API and database connected' : 'API unavailable'))
      .catch(() => setHealth('API unavailable'));
  }, []);

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>EV Ferry</Text>
      <Text accessibilityLiveRegion="polite">{health}</Text>
      <MapView style={styles.map} initialRegion={previewRegion} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 20, paddingTop: 56, backgroundColor: '#fff', gap: 12 },
  title: { fontSize: 28, fontWeight: '600' },
  map: { flex: 1 },
});
