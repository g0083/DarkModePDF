import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { BackHandler } from 'react-native';

/**
 * Registers an Android hardware back button listener while the screen is focused.
 * Return `true` from `onBackPress` to consume the event (prevent default exit).
 */
export function useAndroidBackHandler(onBackPress: () => boolean) {
    useFocusEffect(
        useCallback(() => {
            const subscription = BackHandler.addEventListener(
                'hardwareBackPress',
                onBackPress
            );
            return () => subscription.remove();
        }, [onBackPress])
    );
}
