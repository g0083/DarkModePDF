import { TestIds } from 'react-native-google-mobile-ads';

export const IS_DEV = __DEV__;

export const AdsConfig = {
    // Using TestIds for development as requested to avoid ban.
    // Test App ID: ca-app-pub-3940256099942544~3347511713
    appId: IS_DEV ? 'ca-app-pub-3940256099942544~3347511713' : 'ca-app-pub-9543327719024469~5018259399',
    bannerId: IS_DEV ? TestIds.BANNER : 'ca-app-pub-9543327719024469/1288921466',
    interstitialId: IS_DEV ? TestIds.INTERSTITIAL : 'ca-app-pub-9543327719024469/2817625557',
    rewardedId: IS_DEV ? TestIds.REWARDED : 'ca-app-pub-9543327719024469/3633025538',
};
