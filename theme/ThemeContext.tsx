import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme as useRNColorScheme } from 'react-native';
import { SettingsStorage, type ThemePreference } from '../utils/settingsStorage';
import { darkTheme, lightTheme, type ThemePalette } from './tokens';

interface ThemeContextValue {
    preference: ThemePreference;
    resolvedScheme: 'light' | 'dark';
    isDark: boolean;
    theme: ThemePalette;
    setPreference: (pref: ThemePreference) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue>({
    preference: 'system',
    resolvedScheme: 'light',
    isDark: false,
    theme: lightTheme,
    setPreference: async () => {},
});

export const AppThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const systemScheme = useRNColorScheme();
    const [preference, setPreferenceState] = useState<ThemePreference>('system');

    useEffect(() => {
        let mounted = true;
        SettingsStorage.getThemePreference()
            .then((saved) => {
                if (mounted) setPreferenceState(saved);
            })
            .catch(() => {});
        return () => {
            mounted = false;
        };
    }, []);

    const setPreference = useCallback(async (pref: ThemePreference) => {
        setPreferenceState(pref);
        await SettingsStorage.setThemePreference(pref);
    }, []);

    const resolvedScheme: 'light' | 'dark' =
        preference === 'system'
            ? systemScheme === 'dark'
                ? 'dark'
                : 'light'
            : preference;

    const isDark = resolvedScheme === 'dark';
    const theme = isDark ? darkTheme : lightTheme;

    const value = useMemo(
        () => ({
            preference,
            resolvedScheme,
            isDark,
            theme,
            setPreference,
        }),
        [preference, resolvedScheme, isDark, theme, setPreference]
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useAppTheme = () => useContext(ThemeContext);
