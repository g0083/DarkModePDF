import React, { useEffect } from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';

interface ZoomableImageProps {
    uri: string;
    minScale?: number;
    maxScale?: number;
}

const clampValue = (value: number, min: number, max: number) => {
    'worklet';
    return Math.min(Math.max(value, min), max);
};

export default function ZoomableImage({
    uri,
    minScale = 1,
    maxScale = 6,
}: ZoomableImageProps) {
    const viewWidth = useSharedValue(0);
    const viewHeight = useSharedValue(0);

    const scale = useSharedValue(1);
    const translateX = useSharedValue(0);
    const translateY = useSharedValue(0);

    const pinchStartScale = useSharedValue(1);
    const pinchStartX = useSharedValue(0);
    const pinchStartY = useSharedValue(0);
    const pinchFocalX = useSharedValue(0);
    const pinchFocalY = useSharedValue(0);

    const panStartX = useSharedValue(0);
    const panStartY = useSharedValue(0);

    useEffect(() => {
        scale.value = 1;
        translateX.value = 0;
        translateY.value = 0;
    }, [uri, scale, translateX, translateY]);

    const handleLayout = (event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        viewWidth.value = width;
        viewHeight.value = height;
    };

    const pinchGesture = Gesture.Pinch()
        .onStart((e) => {
            pinchStartScale.value = scale.value;
            pinchStartX.value = translateX.value;
            pinchStartY.value = translateY.value;
            pinchFocalX.value = e.focalX - viewWidth.value / 2;
            pinchFocalY.value = e.focalY - viewHeight.value / 2;
        })
        .onUpdate((e) => {
            const nextScale = clampValue(
                pinchStartScale.value * e.scale,
                minScale * 0.85,
                maxScale
            );
            const scaleRatio = nextScale / pinchStartScale.value;

            const currentFocalX = e.focalX - viewWidth.value / 2;
            const currentFocalY = e.focalY - viewHeight.value / 2;

            const rawX =
                currentFocalX - (pinchFocalX.value - pinchStartX.value) * scaleRatio;
            const rawY =
                currentFocalY - (pinchFocalY.value - pinchStartY.value) * scaleRatio;

            const boundScale = Math.max(nextScale, 1);
            const maxX = (viewWidth.value * (boundScale - 1)) / 2;
            const maxY = (viewHeight.value * (boundScale - 1)) / 2;

            scale.value = nextScale;
            translateX.value = clampValue(rawX, -maxX, maxX);
            translateY.value = clampValue(rawY, -maxY, maxY);
        })
        .onEnd(() => {
            if (scale.value < minScale) {
                scale.value = withTiming(minScale, { duration: 180 });
                translateX.value = withTiming(0, { duration: 180 });
                translateY.value = withTiming(0, { duration: 180 });
            } else {
                const maxX = (viewWidth.value * (scale.value - 1)) / 2;
                const maxY = (viewHeight.value * (scale.value - 1)) / 2;
                translateX.value = withTiming(
                    clampValue(translateX.value, -maxX, maxX),
                    { duration: 150 }
                );
                translateY.value = withTiming(
                    clampValue(translateY.value, -maxY, maxY),
                    { duration: 150 }
                );
            }
        });

    const panGesture = Gesture.Pan()
        .maxPointers(1)
        .minDistance(4)
        .onStart(() => {
            panStartX.value = translateX.value;
            panStartY.value = translateY.value;
        })
        .onUpdate((e) => {
            if (scale.value <= 1.01) {
                return;
            }
            const maxX = (viewWidth.value * (scale.value - 1)) / 2;
            const maxY = (viewHeight.value * (scale.value - 1)) / 2;
            translateX.value = clampValue(panStartX.value + e.translationX, -maxX, maxX);
            translateY.value = clampValue(panStartY.value + e.translationY, -maxY, maxY);
        });

    const doubleTapGesture = Gesture.Tap()
        .numberOfTaps(2)
        .maxDelay(250)
        .onEnd((e, success) => {
            if (!success) {
                return;
            }
            if (scale.value > 1.05) {
                scale.value = withTiming(1, { duration: 200 });
                translateX.value = withTiming(0, { duration: 200 });
                translateY.value = withTiming(0, { duration: 200 });
            } else {
                const targetScale = 2.5;
                const fx = e.x - viewWidth.value / 2;
                const fy = e.y - viewHeight.value / 2;
                const maxX = (viewWidth.value * (targetScale - 1)) / 2;
                const maxY = (viewHeight.value * (targetScale - 1)) / 2;
                const nextX = clampValue(fx - fx * targetScale, -maxX, maxX);
                const nextY = clampValue(fy - fy * targetScale, -maxY, maxY);

                scale.value = withTiming(targetScale, { duration: 200 });
                translateX.value = withTiming(nextX, { duration: 200 });
                translateY.value = withTiming(nextY, { duration: 200 });
            }
        });

    const composedGesture = Gesture.Simultaneous(
        pinchGesture,
        panGesture,
        doubleTapGesture
    );

    const animatedStyle = useAnimatedStyle(() => ({
        transform: [
            { translateX: translateX.value },
            { translateY: translateY.value },
            { scale: scale.value },
        ],
    }));

    return (
        <View style={styles.container} onLayout={handleLayout}>
            <GestureDetector gesture={composedGesture}>
                <Animated.View style={styles.gestureArea}>
                    <Animated.Image
                        source={{ uri }}
                        style={[styles.image, animatedStyle]}
                        resizeMode="contain"
                    />
                </Animated.View>
            </GestureDetector>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        width: '100%',
        height: '100%',
        overflow: 'hidden',
    },
    gestureArea: {
        flex: 1,
        width: '100%',
        height: '100%',
        justifyContent: 'center',
        alignItems: 'center',
    },
    image: {
        width: '100%',
        height: '100%',
    },
});
