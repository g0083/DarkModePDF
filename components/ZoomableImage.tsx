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
    imageWidth?: number;
    imageHeight?: number;
    minScale?: number;
    maxScale?: number;
}

const clampValue = (value: number, min: number, max: number) => {
    'worklet';
    return Math.min(Math.max(value, min), max);
};

export default function ZoomableImage({
    uri,
    imageWidth = 0,
    imageHeight = 0,
    minScale = 1,
    maxScale = 6,
}: ZoomableImageProps) {
    const viewWidth = useSharedValue(0);
    const viewHeight = useSharedValue(0);
    const naturalWidth = useSharedValue(imageWidth);
    const naturalHeight = useSharedValue(imageHeight);

    const scale = useSharedValue(1);
    const translateX = useSharedValue(0);
    const translateY = useSharedValue(0);

    const isPinching = useSharedValue(false);
    const pinchStartScale = useSharedValue(1);
    const pinchStartX = useSharedValue(0);
    const pinchStartY = useSharedValue(0);
    const pinchFocalX = useSharedValue(0);
    const pinchFocalY = useSharedValue(0);

    const panStartX = useSharedValue(0);
    const panStartY = useSharedValue(0);
    const panBlockedByPinch = useSharedValue(false);

    useEffect(() => {
        naturalWidth.value = imageWidth;
        naturalHeight.value = imageHeight;
    }, [imageWidth, imageHeight, naturalWidth, naturalHeight]);

    useEffect(() => {
        scale.value = 1;
        translateX.value = 0;
        translateY.value = 0;
        isPinching.value = false;
        panBlockedByPinch.value = false;
    }, [uri, scale, translateX, translateY, isPinching, panBlockedByPinch]);

    const handleLayout = (event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        viewWidth.value = width;
        viewHeight.value = height;
    };

    const getMaxOffset = (currentScale: number) => {
        'worklet';
        const vw = viewWidth.value;
        const vh = viewHeight.value;
        if (vw <= 0 || vh <= 0 || currentScale <= 1) {
            return { maxX: 0, maxY: 0 };
        }

        const nw = naturalWidth.value;
        const nh = naturalHeight.value;
        let fittedW = vw;
        let fittedH = vh;

        if (nw > 0 && nh > 0) {
            const imgAspect = nw / nh;
            const viewAspect = vw / vh;
            if (imgAspect > viewAspect) {
                fittedW = vw;
                fittedH = vw / imgAspect;
            } else {
                fittedH = vh;
                fittedW = vh * imgAspect;
            }
        }

        const maxX = Math.max(0, (fittedW * currentScale - vw) / 2);
        const maxY = Math.max(0, (fittedH * currentScale - vh) / 2);
        return { maxX, maxY };
    };

    const pinchGesture = Gesture.Pinch()
        .onStart((e) => {
            isPinching.value = true;
            panBlockedByPinch.value = true;
            pinchStartScale.value = scale.value;
            pinchStartX.value = translateX.value;
            pinchStartY.value = translateY.value;
            pinchFocalX.value = e.focalX - viewWidth.value / 2;
            pinchFocalY.value = e.focalY - viewHeight.value / 2;
        })
        .onUpdate((e) => {
            // Ignore trailing 1-finger frames while lifting fingers to avoid focal-point jumps
            if (e.numberOfPointers < 2) {
                return;
            }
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

            const { maxX, maxY } = getMaxOffset(Math.max(nextScale, 1));

            scale.value = nextScale;
            translateX.value = clampValue(rawX, -maxX, maxX);
            translateY.value = clampValue(rawY, -maxY, maxY);
        })
        .onEnd(() => {
            if (scale.value < minScale) {
                scale.value = withTiming(minScale, { duration: 180 });
                translateX.value = withTiming(0, { duration: 180 });
                translateY.value = withTiming(0, { duration: 180 });
            }
        })
        .onFinalize(() => {
            isPinching.value = false;
        });

    const panGesture = Gesture.Pan()
        .maxPointers(1)
        .minDistance(4)
        .onStart(() => {
            panBlockedByPinch.value = isPinching.value;
            panStartX.value = translateX.value;
            panStartY.value = translateY.value;
        })
        .onUpdate((e) => {
            if (isPinching.value || e.numberOfPointers !== 1) {
                panBlockedByPinch.value = true;
                return;
            }
            if (panBlockedByPinch.value || scale.value <= 1.01) {
                return;
            }
            const { maxX, maxY } = getMaxOffset(scale.value);
            translateX.value = clampValue(panStartX.value + e.translationX, -maxX, maxX);
            translateY.value = clampValue(panStartY.value + e.translationY, -maxY, maxY);
        })
        .onFinalize(() => {
            panBlockedByPinch.value = false;
        });

    const doubleTapGesture = Gesture.Tap()
        .numberOfTaps(2)
        .maxDelay(250)
        .onEnd((e, success) => {
            if (!success || isPinching.value) {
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
                const { maxX, maxY } = getMaxOffset(targetScale);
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
