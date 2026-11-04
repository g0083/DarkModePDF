import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Localization from 'expo-localization';

// Import translation resources
import en from './locales/en.json';
import ja from './locales/ja.json';
import zhHans from './locales/zh-Hans.json';
import zhHant from './locales/zh-Hant.json';
import es from './locales/es.json';
import hi from './locales/hi.json';
import ar from './locales/ar.json';
import pt from './locales/pt.json';
import bn from './locales/bn.json';
import ru from './locales/ru.json';
import fr from './locales/fr.json';
import de from './locales/de.json';
import id from './locales/id.json';

const resources = {
    en: { translation: en },
    ja: { translation: ja },
    'zh-Hans': { translation: zhHans },
    'zh-Hant': { translation: zhHant },
    es: { translation: es },
    hi: { translation: hi },
    ar: { translation: ar },
    pt: { translation: pt },
    bn: { translation: bn },
    ru: { translation: ru },
    fr: { translation: fr },
    de: { translation: de },
    id: { translation: id },
};

const LOCALE_PERSISTENCE_KEY = 'language';

const initI18n = async () => {
    let savedLanguage = await AsyncStorage.getItem(LOCALE_PERSISTENCE_KEY);

    if (!savedLanguage) {
        // Auto-detect
        const locale = Localization.getLocales()[0];
        savedLanguage = locale ? locale.languageCode : 'en';
    }

    i18n
        .use(initReactI18next)
        .init({
            resources,
            lng: savedLanguage || 'en',
            fallbackLng: 'en',
            interpolation: {
                escapeValue: false,
            },
            compatibilityJSON: 'v4',
        });
};

initI18n();

export default i18n;
