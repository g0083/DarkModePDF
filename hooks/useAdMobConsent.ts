import { useEffect, useState } from 'react';
import mobileAds, { AdsConsent, AdsConsentDebugGeography, AdsConsentStatus } from 'react-native-google-mobile-ads';
import { IS_DEV } from '../utils/AdsConfig';

export const useAdMobConsent = () => {
    const [isMobileAdsStart, setIsMobileAdsStart] = useState(false);

    useEffect(() => {
        const init = async () => {
            try {
                console.log('AdMob: Requesting consent info update...');

                // Debug settings to force consent form for testing
                const debugOptions = IS_DEV ? {
                    debugGeography: AdsConsentDebugGeography.EEA,
                    testDeviceIdentifiers: ['TEST_EMULATOR'] // Add specific device IDs if testing on real device
                } : undefined;

                const consentInfo = await AdsConsent.requestInfoUpdate(debugOptions);

                if (
                    consentInfo.isConsentFormAvailable &&
                    consentInfo.status === AdsConsentStatus.REQUIRED
                ) {
                    console.log('AdMob: Showing consent form...');
                    const { status } = await AdsConsent.showForm();
                    console.log('AdMob: Consent form closed with status:', status);
                }
            } catch (error) {
                console.warn('AdMob Consent Error:', error);
            } finally {
                console.log('AdMob: Initializing SDK...');
                // Initialize the Mobile Ads SDK
                await mobileAds().initialize();
                setIsMobileAdsStart(true);
                console.log('AdMob: SDK Initialized');
            }
        };

        init();
    }, []);

    return { isMobileAdsStart };
};
