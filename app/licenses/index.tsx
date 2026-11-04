import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { licenses, mitLicenseText } from '../../utils/licenses';

export default function LicensesScreen() {
    const { t } = useTranslation();
    const router = useRouter();

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
                    <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>{t('licenses')}</Text>
            </View>

            <ScrollView style={styles.content}>
                <Text style={styles.intro}>{t('licensesIntro')}</Text>

                {licenses.map((license, index) => (
                    <View key={index} style={styles.licenseCard}>
                        <Text style={styles.libName}>{license.name}</Text>
                        <Text style={styles.libVersion}>v{license.version}</Text>
                        <Text style={styles.copyright}>{license.copyright}</Text>
                        <Text style={styles.licenseType}>{license.license} License</Text>
                        <View style={styles.divider} />
                        <Text style={styles.licenseText}>{mitLicenseText}</Text>
                    </View>
                ))}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#121212',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 20,
        backgroundColor: '#1E1E1E',
        borderBottomWidth: 1,
        borderBottomColor: '#333',
    },
    backButton: {
        padding: 5,
        marginRight: 10,
    },
    headerTitle: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    content: {
        flex: 1,
        padding: 15,
    },
    intro: {
        color: '#E0E0E0',
        marginBottom: 20,
        fontSize: 14,
    },
    licenseCard: {
        backgroundColor: '#1E1E1E',
        borderRadius: 8,
        padding: 15,
        marginBottom: 15,
        borderWidth: 1,
        borderColor: '#333',
    },
    libName: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#FFFFFF',
        marginBottom: 2,
    },
    libVersion: {
        fontSize: 12,
        color: '#888',
        marginBottom: 5,
    },
    copyright: {
        fontSize: 12,
        color: '#B0B0B0',
        marginBottom: 5,
    },
    licenseType: {
        fontSize: 12,
        color: '#4CAF50',
        fontWeight: 'bold',
    },
    divider: {
        height: 1,
        backgroundColor: '#333',
        marginVertical: 10,
    },
    licenseText: {
        fontSize: 10,
        color: '#888',
        lineHeight: 14,
    },
});
