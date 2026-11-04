import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React from 'react';

import { HapticTab } from '@/components/haptic-tab';
import { IconSymbol } from '@/components/ui/icon-symbol';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTranslation } from 'react-i18next';

export default function TabLayout() {
  const colorScheme = useColorScheme();
  const { t } = useTranslation();

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: Colors[colorScheme ?? 'light'].tint,
        headerShown: true,
        tabBarButton: HapticTab,
        headerStyle: {
          backgroundColor: '#1E1E1E',
        },
        headerTintColor: '#FFFFFF',
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: t('title'),
          tabBarLabel: t('title'), // Optional: short label if needed
          tabBarIcon: ({ color }) => <IconSymbol size={28} name="house.fill" color={color} />,
          // Removed headerRight settings button
        }}
      />
      <Tabs.Screen
        name="explore"
        options={{
          title: t('settingsTitle'),
          tabBarLabel: t('settingsTitle'),
          tabBarIcon: ({ color }) => <Ionicons size={28} name="settings-sharp" color={color} />,
          headerShown: false, // We use custom header in explore.tsx (SettingsScreen)
        }}
      />
    </Tabs>
  );
}
