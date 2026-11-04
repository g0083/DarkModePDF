import { ThemedText } from '@/components/themed-text';
import { Fonts } from '@/constants/theme';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { HistoryModal } from '../../components/HistoryModal';
import { LanguageSelector } from '../../components/LanguageSelector';
import { PrivacyPolicyModal } from '../../components/PrivacyPolicyModal';
import { ConversionMode, SettingsStorage } from '../../utils/settingsStorage';

export default function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();

  // State
  const [showLanguageModal, setShowLanguageModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [defaultMode, setDefaultMode] = useState<ConversionMode>('smart');
  const [suffix, setSuffix] = useState('');
  const [version, setVersion] = useState('1.0.0');

  // Secret Features
  const [tapCount, setTapCount] = useState(0);
  const [showSecretInput, setShowSecretInput] = useState(false);
  const [secretCode, setSecretCode] = useState('');
  const [isAdFree, setIsAdFree] = useState(false);

  // Load settings when screen comes into focus
  useFocusEffect(
    useCallback(() => {
      loadSettings();
    }, [])
  );

  useEffect(() => {
    const pkgVersion = Constants.expoConfig?.version || '1.0.0';
    setVersion(pkgVersion);
  }, []);

  const loadSettings = async () => {
    const mode = await SettingsStorage.getDefaultMode();
    const suf = await SettingsStorage.getSuffix();
    const adFree = await SettingsStorage.getAdFreeStatus();
    setDefaultMode(mode);
    setSuffix(suf);
    setIsAdFree(adFree);

    // If already ad-free, maybe show status somewhere or hide secret input?
    // User demand: tap 10 times to show input.
  };

  const handleSaveSuffix = async () => {
    await SettingsStorage.setSuffix(suffix);
  };

  const toggleMode = async () => {
    const modes: ConversionMode[] = ['smart', 'standard', 'raster'];
    const currentIndex = modes.indexOf(defaultMode);
    const nextMode = modes[(currentIndex + 1) % modes.length];
    setDefaultMode(nextMode);
    await SettingsStorage.setDefaultMode(nextMode);
  };

  const getModeLabel = (mode: ConversionMode) => {
    switch (mode) {
      case 'smart': return t('modeSmart').split('(')[0].trim();
      case 'standard': return t('modeStandard').split('(')[0].trim();
      case 'raster': return t('modeRaster').split('(')[0].trim();
      default: return mode;
    }
  };

  const getCurrentLanguageName = () => {
    const languages: { [key: string]: string } = {
      'en': 'English',
      'ja': '日本語',
      'zh-Hans': '简体中文',
      'zh-Hant': '繁體中文',
      'es': 'Español',
      'hi': 'हिन्दी',
      'ar': 'العربية',
      'pt': 'Português',
      'bn': 'বাংলা',
      'ru': 'Русский',
      'fr': 'Français',
      'de': 'Deutsch',
      'id': 'Bahasa Indonesia',
    };
    return languages[i18n.language] || 'English';
  };

  // Secret Logic
  const handleVersionTap = () => {
    if (isAdFree) return; // Already unlocked

    const newCount = tapCount + 1;
    setTapCount(newCount);

    if (newCount >= 10) {
      setShowSecretInput(true);
      setTapCount(0);
      Alert.alert('Dev Mode', 'Enter unlock code.');
    }
  };

  const handleVerifyCode = async () => {
    if (secretCode === '4X7VAfJeVMqJxtEwNgmB') {
      await SettingsStorage.setAdFreeStatus(true);
      setIsAdFree(true);
      setShowSecretInput(false);
      Alert.alert(t('success'), 'Premium features unlocked. Ads removed.');
    } else {
      Alert.alert(t('error'), 'Invalid code.');
      setSecretCode('');
    }
  };

  return (
    <View style={styles.container}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets={true}
          showsVerticalScrollIndicator={false}
        >
        {/* Header Title */}
        <View style={styles.header}>
          <ThemedText type="title" style={styles.headerTitle}>{t('settingsTitle')}</ThemedText>
        </View>

        {/* Section: General */}
        <View style={styles.section}>
          <ThemedText type="subtitle" style={styles.sectionTitle}>{t('generalSettings')}</ThemedText>

          <TouchableOpacity style={styles.item} onPress={() => setShowLanguageModal(true)}>
            <View style={styles.itemLeft}>
              <Ionicons name="language" size={24} color="#00D9FF" />
              <View style={styles.itemTextContainer}>
                <ThemedText style={styles.itemTitle}>{t('languageSetting')}</ThemedText>
                <ThemedText style={styles.itemSubtitle}>{getCurrentLanguageName()}</ThemedText>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#666" />
          </TouchableOpacity>
        </View>

        {/* Section: Conversion */}
        <View style={styles.section}>
          <ThemedText type="subtitle" style={styles.sectionTitle}>{t('conversionSettings')}</ThemedText>

          <View style={styles.item}>
            <View style={styles.itemLeft}>
              <Ionicons name="text-outline" size={24} color="#00D9FF" />
              <View style={styles.itemTextContainer}>
                <ThemedText style={styles.itemTitle}>{t('fileSuffix')}</ThemedText>
                <TextInput
                  style={styles.input}
                  value={suffix}
                  onChangeText={setSuffix}
                  onEndEditing={handleSaveSuffix}
                  placeholder={t('suffixPlaceholder')}
                  placeholderTextColor="#666"
                  returnKeyType="done"
                  blurOnSubmit={true}
                />
                <ThemedText style={styles.itemSubtitle}>{t('suffixHint')}</ThemedText>
              </View>
            </View>
          </View>

          <TouchableOpacity style={styles.item} onPress={toggleMode}>
            <View style={styles.itemLeft}>
              <Ionicons name="options-outline" size={24} color="#00D9FF" />
              <View style={styles.itemTextContainer}>
                <ThemedText style={styles.itemTitle}>{t('defaultMode')}</ThemedText>
                <ThemedText style={styles.itemSubtitle}>{getModeLabel(defaultMode)}</ThemedText>
              </View>
            </View>
            <Ionicons name="swap-horizontal" size={20} color="#666" />
          </TouchableOpacity>
        </View>

        {/* Section: Data */}
        <View style={styles.section}>
          <ThemedText type="subtitle" style={styles.sectionTitle}>{t('dataSettings')}</ThemedText>

          <TouchableOpacity style={styles.item} onPress={() => setShowHistoryModal(true)}>
            <View style={styles.itemLeft}>
              <Ionicons name="time-outline" size={24} color="#00D9FF" />
              <View style={styles.itemTextContainer}>
                <ThemedText style={styles.itemTitle}>{t('conversionHistory')}</ThemedText>
                <ThemedText style={styles.itemSubtitle}>{t('historyTitle')}</ThemedText>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#666" />
          </TouchableOpacity>
        </View>

        {/* Section: About */}
        <View style={styles.section}>
          <ThemedText type="subtitle" style={styles.sectionTitle}>{t('aboutApp')}</ThemedText>

          <TouchableOpacity style={styles.item} onPress={() => setShowPrivacyModal(true)}>
            <View style={styles.itemLeft}>
              <Ionicons name="shield-checkmark-outline" size={24} color="#E0E0E0" />
              <ThemedText style={styles.itemTitle}>{t('privacyPolicy')}</ThemedText>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#666" />
          </TouchableOpacity>

          <TouchableOpacity style={styles.item} onPress={() => router.push('/licenses' as any)}>
            <View style={styles.itemLeft}>
              <Ionicons name="document-text-outline" size={24} color="#E0E0E0" />
              <ThemedText style={styles.itemTitle}>{t('licenses')}</ThemedText>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#666" />
          </TouchableOpacity>

          <TouchableOpacity style={styles.item} activeOpacity={0.7} onPress={handleVersionTap}>
            <View style={styles.itemLeft}>
              <Ionicons name="information-circle-outline" size={24} color={isAdFree ? "#FFD700" : "#E0E0E0"} />
              <View style={styles.itemTextContainer}>
                <ThemedText style={styles.itemTitle}>{t('appVersion')}</ThemedText>
                <ThemedText style={styles.itemSubtitle}>
                  v{version} {isAdFree ? '★ Premium' : ''}
                </ThemedText>
              </View>
            </View>
          </TouchableOpacity>
        </View>

        {/* Secret Input Section */}
        {showSecretInput && !isAdFree && (
          <View style={styles.section}>
            <ThemedText type="subtitle" style={styles.sectionTitle}>Unlock Code</ThemedText>
            <View style={styles.item}>
              <View style={styles.itemLeft}>
                <Ionicons name="key-outline" size={24} color="#FFD700" />
                <View style={styles.itemTextContainer}>
                  <TextInput
                    style={styles.input}
                    value={secretCode}
                    onChangeText={setSecretCode}
                    placeholder="Enter Code"
                    placeholderTextColor="#666"
                    autoCapitalize="none"
                  />
                </View>
                <TouchableOpacity onPress={handleVerifyCode}>
                  <Ionicons name="arrow-forward-circle" size={30} color="#00D9FF" />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}

        <View style={{ height: 60 }} />
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Modals */}
      <LanguageSelector
        visible={showLanguageModal}
        onClose={() => setShowLanguageModal(false)}
        isFirstLaunch={false}
      />

      <HistoryModal
        visible={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
      />

      <PrivacyPolicyModal
        visible={showPrivacyModal}
        onClose={() => setShowPrivacyModal(false)}
        isInitial={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#121212',
  },
  scrollContent: {
    paddingTop: 60,
    paddingBottom: 150,
  },
  header: {
    paddingHorizontal: 20,
    marginBottom: 20,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontFamily: Fonts.rounded,
    fontSize: 34,
  },
  section: {
    marginBottom: 30,
    paddingHorizontal: 20,
  },
  sectionTitle: {
    color: '#888',
    marginBottom: 10,
    fontSize: 14,
    textTransform: 'uppercase',
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1E1E1E',
    padding: 15,
    borderRadius: 12,
    marginBottom: 10,
    minHeight: 70,
  },
  itemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 15,
  },
  itemTextContainer: {
    flex: 1,
  },
  itemTitle: {
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  itemSubtitle: {
    fontSize: 13,
    color: '#999',
    marginTop: 2,
  },
  input: {
    color: '#00D9FF',
    fontSize: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#666',
    paddingVertical: 4,
    marginTop: 5,
    width: '100%',
  },
});
