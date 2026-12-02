import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useMemo } from 'react';
import 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import '../i18n/i18n';
import { AppThemeProvider, useAppTheme } from '../theme/ThemeContext';

function RootNavigator() {
    const { isDark, theme } = useAppTheme();

    const navigationTheme = useMemo(() => {
        const base = isDark ? DarkTheme : DefaultTheme;
        return {
            ...base,
            colors: {
                ...base.colors,
                primary: theme.accent,
                background: theme.background,
                card: theme.surface,
                text: theme.text,
                border: theme.border,
                notification: theme.accent,
            },
        };
    }, [isDark, theme]);

    return (
        <ThemeProvider value={navigationTheme}>
            <Stack
                screenOptions={{
                    headerShown: false,
                    contentStyle: { backgroundColor: theme.background },
                    animation: 'slide_from_right',
                }}
            >
                <Stack.Screen name="index" />
                <Stack.Screen name="tool" />
                <Stack.Screen name="history" />
                <Stack.Screen name="settings" />
                <Stack.Screen name="result" />
                <Stack.Screen name="batch-result" />
                <Stack.Screen name="image-result" />
                <Stack.Screen name="licenses/index" />
            </Stack>
            <StatusBar style={isDark ? 'light' : 'dark'} />
        </ThemeProvider>
    );
}

export default function RootLayout() {
    return (
        <SafeAreaProvider>
            <AppThemeProvider>
                <RootNavigator />
            </AppThemeProvider>
        </SafeAreaProvider>
    );
}
