import React from 'react';
import { View, Text, Modal, StyleSheet, TouchableOpacity, FlatList } from 'react-native';
import { useTranslation } from 'react-i18next';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';

const LANGUAGES = [
    { code: 'en', name: 'English', flag: '🇺🇸' },
    { code: 'ja', name: '日本語', flag: '🇯🇵' },
    { code: 'zh-Hans', name: '简体中文', flag: '🇨🇳' },
    { code: 'zh-Hant', name: '繁體中文', flag: '🇭🇰' },
    { code: 'es', name: 'Español', flag: '🇪🇸' },
    { code: 'hi', name: 'हिन्दी', flag: '🇮🇳' },
    { code: 'ar', name: 'العربية', flag: '🇸🇦' },
    { code: 'pt', name: 'Português', flag: '🇧🇷' },
    { code: 'bn', name: 'বাংলা', flag: '🇧🇩' },
    { code: 'ru', name: 'Русский', flag: '🇷🇺' },
    { code: 'fr', name: 'Français', flag: '🇫🇷' },
    { code: 'de', name: 'Deutsch', flag: '🇩🇪' },
    { code: 'id', name: 'Bahasa Indonesia', flag: '🇮🇩' },
];

export const LOCALE_PERSISTENCE_KEY = 'language';
export const HAS_LAUNCHED_KEY = 'has_launched_v2';
const LEGACY_LAUNCHED_KEY = 'has_launched_v1';

interface LanguageSelectorProps {
    visible: boolean;
    onClose: () => void;
    isFirstLaunch: boolean;
}

export const LanguageSelector: React.FC<LanguageSelectorProps> = ({ visible, onClose, isFirstLaunch }) => {
    const { t, i18n } = useTranslation();

    const changeLanguage = async (langCode: string) => {
        await i18n.changeLanguage(langCode);
        await AsyncStorage.setItem(LOCALE_PERSISTENCE_KEY, langCode);

        // Always mark first launch as completed once a language is chosen
        await AsyncStorage.setItem(HAS_LAUNCHED_KEY, 'true');
        await AsyncStorage.setItem(LEGACY_LAUNCHED_KEY, 'true');

        onClose();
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
                    <Text style={styles.modalTitle}>{t('selectLanguage')}</Text>

                    <FlatList
                        data={LANGUAGES}
                        keyExtractor={(item) => item.code}
                        style={styles.list}
                        renderItem={({ item }) => (
                            <TouchableOpacity
                                style={[
                                    styles.languageItem,
                                    i18n.language === item.code && styles.selectedItem
                                ]}
                                onPress={() => changeLanguage(item.code)}
                            >
                                <Text style={styles.flag}>{item.flag}</Text>
                                <Text style={[
                                    styles.languageName,
                                    i18n.language === item.code && styles.selectedText
                                ]}>{item.name}</Text>
                                {i18n.language === item.code && (
                                    <Ionicons name="checkmark" size={20} color="#007AFF" />
                                )}
                            </TouchableOpacity>
                        )}
                    />

                    {!isFirstLaunch && (
                        <TouchableOpacity style={styles.closeButton} onPress={onClose}>
                            <Text style={styles.closeButtonText}>Close</Text>
                        </TouchableOpacity>
                    )}
                </View>
            </View>
        </Modal>
    );
};

const styles = StyleSheet.create({
    centeredView: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: 'rgba(0,0,0,0.5)',
    },
    modalView: {
        width: '90%',
        maxHeight: '80%',
        backgroundColor: 'white',
        borderRadius: 20,
        padding: 20,
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: {
            width: 0,
            height: 2,
        },
        shadowOpacity: 0.25,
        shadowRadius: 4,
        elevation: 5,
    },
    modalTitle: {
        fontSize: 20,
        fontWeight: 'bold',
        marginBottom: 20,
        color: '#333',
    },
    list: {
        width: '100%',
    },
    languageItem: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 15,
        paddingHorizontal: 10,
        borderBottomWidth: 1,
        borderBottomColor: '#f0f0f0',
    },
    selectedItem: {
        backgroundColor: '#f8f9fa'
    },
    flag: {
        fontSize: 24,
        marginRight: 15,
    },
    languageName: {
        fontSize: 18,
        color: '#333',
        flex: 1,
    },
    selectedText: {
        color: '#007AFF',
        fontWeight: 'bold'
    },
    closeButton: {
        marginTop: 20,
        padding: 10,
        width: '100%',
        alignItems: 'center',
    },
    closeButtonText: {
        color: '#007AFF',
        fontSize: 16,
        fontWeight: '600',
    },
});
