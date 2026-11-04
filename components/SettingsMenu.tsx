import React, { useEffect, useState } from 'react';
import { View, Text, Modal, StyleSheet, TouchableOpacity, ScrollView, TextInput } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { SettingsStorage, ConversionMode } from '../utils/settingsStorage';
import Constants from 'expo-constants';

interface SettingsMenuProps {
    visible: boolean;
    onClose: () => void;
    onLanguagePress: () => void;
    onHistoryPress: () => void;
}

export const SettingsMenu: React.FC<SettingsMenuProps> = ({ visible, onClose, onLanguagePress, onHistoryPress }) => {
    const { t, i18n } = useTranslation();
    const [defaultMode, setDefaultMode] = useState<ConversionMode>('smart');
    const [suffix, setSuffix] = useState('');

    const [version, setVersion] = useState('1.0.0');

    useEffect(() => {
        if (visible) {
            loadSettings();
            // Get version
            const pkgVersion = Constants.expoConfig?.version || '1.0.0';
            setVersion(pkgVersion);
        }
    }, [visible]);

    const loadSettings = async () => {
        setDefaultMode(await SettingsStorage.getDefaultMode());
        setSuffix(await SettingsStorage.getSuffix());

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

    // Get current language name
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

    return (
        <Modal
            animationType="slide"
            transparent={true}
            visible={visible}
            onRequestClose={onClose}
        >
            <View style={styles.centeredView}>
                <View style={styles.modalView}>
                    <View style={styles.header}>
                        <Text style={styles.modalTitle}>{t('settingsTitle')}</Text>
                        <TouchableOpacity onPress={onClose} style={styles.closeIcon}>
                            <Ionicons name="close" size={28} color="#FFFFFF" />
                        </TouchableOpacity>
                    </View>

                    <ScrollView style={styles.scrollView}>
                        {/* Section: General */}
                        <Text style={styles.sectionHeader}>{t('generalSettings')}</Text>

                        <TouchableOpacity style={styles.settingItem} onPress={onLanguagePress}>
                            <View style={styles.settingLeft}>
                                <Ionicons name="language" size={24} color="#00D9FF" />
                                <View style={styles.settingTextContainer}>
                                    <Text style={styles.settingTitle}>{t('languageSetting')}</Text>
                                    <Text style={styles.settingSubtitle}>{getCurrentLanguageName()}</Text>
                                </View>
                            </View>
                            <Ionicons name="chevron-forward" size={20} color="#666" />
                        </TouchableOpacity>

                        <View style={styles.settingItem}>
                            <View style={styles.settingLeft}>
                                <Ionicons name="text-outline" size={24} color="#00D9FF" />
                                <View style={styles.settingTextContainer}>
                                    <Text style={styles.settingTitle}>{t('fileSuffix')}</Text>
                                    <TextInput
                                        style={styles.input}
                                        value={suffix}
                                        onChangeText={setSuffix}
                                        onEndEditing={handleSaveSuffix}
                                        placeholder={t('suffixPlaceholder')}
                                        placeholderTextColor="#666"
                                    />
                                    <Text style={styles.settingSubtitle}>{t('suffixHint')}</Text>
                                </View>
                            </View>
                        </View>

                        <View style={styles.divider} />

                        {/* Section: Conversion */}
                        <Text style={styles.sectionHeader}>{t('conversionSettings')}</Text>

                        <TouchableOpacity style={styles.settingItem} onPress={toggleMode}>
                            <View style={styles.settingLeft}>
                                <Ionicons name="options-outline" size={24} color="#00D9FF" />
                                <View style={styles.settingTextContainer}>
                                    <Text style={styles.settingTitle}>{t('defaultMode')}</Text>
                                    <Text style={styles.settingSubtitle}>{getModeLabel(defaultMode)}</Text>
                                </View>
                            </View>
                            <Ionicons name="swap-horizontal" size={20} color="#666" />
                        </TouchableOpacity>



                        <View style={styles.divider} />

                        {/* Section: Data */}
                        <Text style={styles.sectionHeader}>{t('dataSettings')}</Text>

                        <TouchableOpacity style={styles.settingItem} onPress={onHistoryPress}>
                            <View style={styles.settingLeft}>
                                <Ionicons name="time-outline" size={24} color="#00D9FF" />
                                <View style={styles.settingTextContainer}>
                                    <Text style={styles.settingTitle}>{t('conversionHistory')}</Text>
                                    <Text style={styles.settingSubtitle}>{t('historyTitle')}</Text>
                                </View>
                            </View>
                            <Ionicons name="chevron-forward" size={20} color="#666" />
                        </TouchableOpacity>

                        <View style={styles.divider} />

                        {/* Section: About */}
                        <TouchableOpacity style={styles.settingItem} disabled={true}>
                            <View style={styles.settingLeft}>
                                <Ionicons name="information-circle-outline" size={24} color="#999" />
                                <View style={styles.settingTextContainer}>
                                    <Text style={styles.settingTitle}>{t('aboutApp')}</Text>
                                    <Text style={styles.settingSubtitle}>v{version}</Text>
                                </View>
                            </View>
                        </TouchableOpacity>

                        <View style={{ height: 40 }} />
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
};

const styles = StyleSheet.create({
    centeredView: {
        flex: 1,
        justifyContent: 'flex-end',
        backgroundColor: 'rgba(0,0,0,0.5)',
    },
    modalView: {
        backgroundColor: '#1E1E1E',
        borderTopLeftRadius: 20,
        borderTopRightRadius: 20,
        height: '80%',
        shadowColor: '#000',
        shadowOffset: {
            width: 0,
            height: -2,
        },
        shadowOpacity: 0.25,
        shadowRadius: 4,
        elevation: 5,
    },
    header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: 20,
        borderBottomWidth: 1,
        borderBottomColor: '#333',
    },
    modalTitle: {
        fontSize: 24,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    closeIcon: {
        padding: 4,
    },
    scrollView: {
        padding: 0,
    },
    sectionHeader: {
        fontSize: 14,
        color: '#999',
        marginTop: 20,
        marginBottom: 5,
        marginLeft: 20,
        textTransform: 'uppercase',
        fontWeight: 'bold',
    },
    settingItem: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: 20,
        borderBottomWidth: 1,
        borderBottomColor: '#2A2A2A',
        minHeight: 70,
    },
    settingLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
    },
    settingTextContainer: {
        marginLeft: 15,
        flex: 1,
    },
    settingTitle: {
        fontSize: 16,
        color: '#FFFFFF',
        fontWeight: '600',
    },
    settingSubtitle: {
        fontSize: 13,
        color: '#999',
        marginTop: 2,
    },
    divider: {
        height: 8,
        backgroundColor: '#121212',
        marginTop: 10,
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
    disabledItem: {
        opacity: 0.7,
    },
    disabledText: {
        color: '#999',
    },
});
