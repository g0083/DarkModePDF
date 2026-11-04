import React, { useEffect, useState } from 'react';
import { View, Text, Modal, StyleSheet, TouchableOpacity, FlatList, Alert } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { SettingsStorage, HistoryItem } from '../utils/settingsStorage';

interface HistoryModalProps {
    visible: boolean;
    onClose: () => void;
}

export const HistoryModal: React.FC<HistoryModalProps> = ({ visible, onClose }) => {
    const { t } = useTranslation();
    const [history, setHistory] = useState<HistoryItem[]>([]);

    useEffect(() => {
        if (visible) {
            loadHistory();
        }
    }, [visible]);

    const loadHistory = async () => {
        const data = await SettingsStorage.getHistory();
        setHistory(data);
    };

    const handleClearHistory = () => {
        Alert.alert(
            t('clearHistory'),
            t('confirmClearHistory'),
            [
                { text: t('cancel'), style: 'cancel' },
                {
                    text: t('ok'),
                    style: 'destructive',
                    onPress: async () => {
                        await SettingsStorage.clearHistory();
                        loadHistory();
                    }
                }
            ]
        );
    };

    const handleOpenFile = async (item: HistoryItem) => {
        try {
            const fileInfo = await FileSystem.getInfoAsync(item.path);
            if (fileInfo.exists) {
                if (await Sharing.isAvailableAsync()) {
                    await Sharing.shareAsync(item.path);
                } else {
                    Alert.alert(t('error'), t('sharingNotAvailable'));
                }
            } else {
                Alert.alert(t('error'), t('fileNotFound'));
            }
        } catch (error) {
            console.error('Error opening file:', error);
            Alert.alert(t('error'), 'Failed to open file');
        }
    };

    const renderItem = ({ item }: { item: HistoryItem }) => (
        <TouchableOpacity style={styles.historyItem} onPress={() => handleOpenFile(item)}>
            <View style={styles.iconContainer}>
                <Ionicons name="document-text-outline" size={24} color="#00D9FF" />
            </View>
            <View style={styles.historyContent}>
                <Text style={styles.filename} numberOfLines={1}>{item.filename}</Text>
                <Text style={styles.date}>
                    {new Date(item.date).toLocaleString()} • {item.mode}
                </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#666" />
        </TouchableOpacity>
    );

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
                        <Text style={styles.modalTitle}>{t('historyTitle')}</Text>
                        <View style={styles.headerRight}>
                            {history.length > 0 && (
                                <TouchableOpacity onPress={handleClearHistory} style={styles.clearButton}>
                                    <Ionicons name="trash-outline" size={24} color="#FF453A" />
                                </TouchableOpacity>
                            )}
                            <TouchableOpacity onPress={onClose} style={styles.closeIcon}>
                                <Ionicons name="close" size={28} color="#FFFFFF" />
                            </TouchableOpacity>
                        </View>
                    </View>

                    {history.length === 0 ? (
                        <View style={styles.emptyContainer}>
                            <Ionicons name="time-outline" size={48} color="#666" />
                            <Text style={styles.emptyText}>{t('historyEmpty')}</Text>
                        </View>
                    ) : (
                        <FlatList
                            data={history}
                            keyExtractor={(item) => item.id}
                            renderItem={renderItem}
                            contentContainerStyle={styles.listContent}
                        />
                    )}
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
        height: '90%',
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
    headerRight: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    modalTitle: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    closeIcon: {
        padding: 4,
        marginLeft: 15,
    },
    clearButton: {
        padding: 4,
    },
    listContent: {
        paddingBottom: 40,
    },
    historyItem: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 15,
        borderBottomWidth: 1,
        borderBottomColor: '#2A2A2A',
    },
    iconContainer: {
        width: 40,
        alignItems: 'center',
    },
    historyContent: {
        flex: 1,
        marginLeft: 10,
        marginRight: 10,
    },
    filename: {
        fontSize: 16,
        color: '#FFFFFF',
        marginBottom: 4,
    },
    date: {
        fontSize: 12,
        color: '#999',
    },
    emptyContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    emptyText: {
        marginTop: 15,
        fontSize: 16,
        color: '#999',
    },
});
