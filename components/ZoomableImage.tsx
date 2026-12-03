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

// Reject single-frame focal-point teleports caused by Android ACTION_POINTER_UP
// when one finger lifts slightly before the other.
const MAX_FRAME_FOCAL_JUMP_PX = 45;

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
    const panStartX = useSharedValue(0);
    const panStartY = useSharedValue(0);
    const prevFocalX = useSharedValue(0);
    const prevFocalY = useSharedValue(0);
    const prevGestureScale = useSharedValue(1);
    const hasPrevFrame = useSharedValue(false);

    useEffect(() => {
        naturalWidth.value = imageWidth;
        naturalHeight.value = imageHeight;
    }, [imageWidth, imageHeight, naturalWidth, naturalHeight]);

    useEffect(() => {
        scale.value = 1;
        translateX.value = 0;
        translateY.value = 0;
        isPinching.value = false;
        hasPrevFrame.value = false;
    }, [uri, scale, translateX, translateY, isPinching, hasPrevFrame]);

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

    // Two-finger pinch handles both zoom and pan simultaneously (no 1-finger pan interference)
    const pinchGesture = Gesture.Pinch()
        .onStart((e) => {
            isPinching.value = true;
            if (e.numberOfPointers === 2) {
                prevFocalX.value = e.focalX - viewWidth.value / 2;
                prevFocalY.value = e.focalY - viewHeight.value / 2;
                prevGestureScale.value = e.scale > 0 ? e.scale : 1;
                hasPrevFrame.value = true;
            } else {
                hasPrevFrame.value = false;
            }
        })
        .onUpdate((e) => {
            if (e.numberOfPointers !== 2) {
                hasPrevFrame.value = false;
                return;
            }

            const curFocalX = e.focalX - viewWidth.value / 2;
            const curFocalY = e.focalY - viewHeight.value / 2;
            const curGestureScale = e.scale > 0 ? e.scale : 1;

            if (!hasPrevFrame.value) {
                prevFocalX.value = curFocalX;
                prevFocalY.value = curFocalY;
                prevGestureScale.value = curGestureScale;
                hasPrevFrame.value = true;
                return;
            }

            const lastFx = prevFocalX.value;
            const lastFy = prevFocalY.value;
            const lastGestureScale = prevGestureScale.value;

            const dfx = curFocalX - lastFx;
            const dfy = curFocalY - lastFy;
            const scaleFactor = lastGestureScale > 0 ? curGestureScale / lastGestureScale : 1;

            prevFocalX.value = curFocalX;
            prevFocalY.value = curFocalY;
            prevGestureScale.value = curGestureScale;

            // Drop single-frame focal-point or scale spikes (e.g. when one finger lifts first)
            if (
                Math.abs(dfx) > MAX_FRAME_FOCAL_JUMP_PX ||
                Math.abs(dfy) > MAX_FRAME_FOCAL_JUMP_PX ||
                scaleFactor < 0.7 ||
                scaleFactor > 1.4
            ) {
                return;
            }

            const nextScale = clampValue(
                scale.value * scaleFactor,
                minScale * 0.85,
                maxScale
            );
            const actualRatio = scale.value > 0 ? nextScale / scale.value : 1;

            const rawX = curFocalX - (lastFx - translateX.value) * actualRatio;
            const rawY = curFocalY - (lastFy - translateY.value) * actualRatio;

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
            hasPrevFrame.value = false;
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

    const panGesture = Gesture.Pan()
        .minPointers(1)
        .maxPointers(1)
        .onStart(() => {
            panStartX.value = translateX.value;
            panStartY.value = translateY.value;
        })
        .onUpdate((e) => {
            if (isPinching.value || scale.value <= 1.01) {
                return;
            }
            const { maxX, maxY } = getMaxOffset(scale.value);
            translateX.value = clampValue(panStartX.value + e.translationX, -maxX, maxX);
            translateY.value = clampValue(panStartY.value + e.translationY, -maxY, maxY);
        });

    const composedGesture = Gesture.Simultaneous(pinchGesture, panGesture, doubleTapGesture);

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
