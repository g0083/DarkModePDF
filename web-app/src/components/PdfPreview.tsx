import React, { memo, useEffect, useRef, useState } from 'react';
import { Document, Page } from 'react-pdf';
import { Icons } from './Icons';

interface PdfPreviewProps {
    url: string;
    singlePage?: boolean;
    horizontal?: boolean;
    rotation?: 0 | 90 | 180 | 270;
    password?: string;
    loadingText: string;
    errorText: string;
    lockedText?: string;
}

interface LazyPageCardProps {
    pageNumber: number;
    numPages: number;
    baseWidth: number;
    maxBoxWidth: number;
    rotation: 0 | 90 | 180 | 270;
    horizontal: boolean;
    singlePage: boolean;
    eager: boolean;
}

const LazyPageCard: React.FC<LazyPageCardProps> = memo(
    ({
        pageNumber,
        numPages,
        baseWidth,
        maxBoxWidth,
        rotation,
        horizontal,
        singlePage,
        eager,
    }) => {
        const containerRef = useRef<HTMLDivElement | null>(null);
        const [shouldRender, setShouldRender] = useState(
            () => eager || typeof IntersectionObserver === 'undefined'
        );
        const [aspectRatio, setAspectRatio] = useState<number>(1.414); // default A4 aspect

        useEffect(() => {
            if (eager || shouldRender) return;
            const el = containerRef.current;
            if (!el || typeof IntersectionObserver === 'undefined') {
                return;
            }
            const observer = new IntersectionObserver(
                (entries) => {
                    if (entries.some((e) => e.isIntersecting)) {
                        setShouldRender(true);
                        observer.disconnect();
                    }
                },
                { rootMargin: '400px' }
            );
            observer.observe(el);
            return () => observer.disconnect();
        }, [eager, shouldRender]);

        const naturalWidth = baseWidth;
        const naturalHeight = Math.max(1, Math.round(baseWidth * aspectRatio));
        const isQuarterTurn = rotation === 90 || rotation === 270;
        const rotatedW = isQuarterTurn ? naturalHeight : naturalWidth;
        const rotatedH = isQuarterTurn ? naturalWidth : naturalHeight;
        const fitScale = rotatedW > maxBoxWidth ? maxBoxWidth / rotatedW : 1;
        const boxW = Math.round(rotatedW * fitScale);
        const boxH = Math.round(rotatedH * fitScale);

        return (
            <div
                ref={containerRef}
                className={`relative rounded-xl overflow-hidden border shadow-sm shrink-0 flex items-center justify-center ${
                    horizontal ? 'snap-center' : ''
                }`}
                style={{
                    borderColor: 'var(--border)',
                    backgroundColor: 'var(--surface-elevated)',
                    width: boxW,
                    height: boxH,
                }}
            >
                {shouldRender ? (
                    <div
                        style={
                            rotation === 0
                                ? { width: naturalWidth, height: naturalHeight }
                                : {
                                      position: 'absolute',
                                      left: '50%',
                                      top: '50%',
                                      width: naturalWidth,
                                      height: naturalHeight,
                                      transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(${fitScale})`,
                                      transformOrigin: 'center center',
                                  }
                        }
                    >
                        <Page
                            pageNumber={pageNumber}
                            width={naturalWidth}
                            renderTextLayer={false}
                            renderAnnotationLayer={false}
                            loading=""
                            onLoadSuccess={(page) => {
                                const vp = page.getViewport({ scale: 1 });
                                if (vp.width > 0 && vp.height > 0) {
                                    setAspectRatio(vp.height / vp.width);
                                }
                            }}
                        />
                    </div>
                ) : (
                    <div
                        className="w-full h-full flex items-center justify-center text-xs"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        {pageNumber} / {numPages}
                    </div>
                )}

                {!singlePage && (
                    <div className="absolute top-2 right-2 bg-black/75 text-white text-[11px] font-bold px-2 py-0.5 rounded-full pointer-events-none">
                        {pageNumber} / {numPages}
                    </div>
                )}
                {rotation !== 0 && (
                    <div
                        className="absolute top-2 left-2 text-[11px] font-bold px-2 py-0.5 rounded-full pointer-events-none"
                        style={{
                            backgroundColor: 'var(--accent)',
                            color: 'var(--accent-on)',
                        }}
                    >
                        +{rotation}°
                    </div>
                )}
            </div>
        );
    }
);

export const PdfPreview: React.FC<PdfPreviewProps> = memo(
    ({
        url,
        singlePage = false,
        horizontal = false,
        rotation = 0,
        password,
        loadingText,
        errorText,
        lockedText = 'Enter password to unlock preview',
    }) => {
        const [debouncedPassword, setDebouncedPassword] = useState(password || '');
        useEffect(() => {
            const timer = setTimeout(() => setDebouncedPassword(password || ''), 300);
            return () => clearTimeout(timer);
        }, [password]);

        const docKey = `${url}_${debouncedPassword}`;
        const [trackedKey, setTrackedKey] = useState(docKey);
        const [numPages, setNumPages] = useState(0);
        const [isLocked, setIsLocked] = useState(false);
        const triedPasswordRef = useRef(false);
        const [containerWidth, setContainerWidth] = useState(() =>
            Math.min(640, typeof window !== 'undefined' ? window.innerWidth - 48 : 600)
        );

        if (trackedKey !== docKey) {
            setTrackedKey(docKey);
            setNumPages(0);
            setIsLocked(false);
        }

        useEffect(() => {
            triedPasswordRef.current = false;
        }, [docKey]);

        useEffect(() => {
            const onResize = () => {
                setContainerWidth(Math.min(640, window.innerWidth - 48));
            };
            window.addEventListener('resize', onResize);
            return () => window.removeEventListener('resize', onResize);
        }, []);

        const pagesToRender = singlePage ? (numPages > 0 ? 1 : 0) : numPages;
        const horizontalPageWidth = Math.min(340, Math.max(220, containerWidth - 36));
        const baseWidth = horizontal
            ? horizontalPageWidth
            : singlePage
              ? Math.min(420, containerWidth)
              : containerWidth;
        const maxBoxWidth = horizontal ? horizontalPageWidth : containerWidth;

        if (isLocked) {
            return (
                <div
                    className="py-12 px-4 flex flex-col items-center justify-center gap-2 text-center"
                    style={{ color: 'var(--text-secondary)' }}
                >
                    <Icons.Lock className="w-7 h-7" style={{ color: 'var(--text-muted)' }} />
                    <p className="text-xs font-medium">{lockedText}</p>
                </div>
            );
        }

        return (
            <div className="w-full">
                <Document
                    key={docKey}
                    file={url}
                    onLoadSuccess={({ numPages: count }) => {
                        setNumPages(count);
                        setIsLocked(false);
                    }}
                    onPassword={(callback) => {
                        if (debouncedPassword && !triedPasswordRef.current) {
                            triedPasswordRef.current = true;
                            callback(debouncedPassword);
                        } else {
                            setIsLocked(true);
                        }
                    }}
                    loading={
                        <div
                            className="py-10 text-center text-sm animate-pulse"
                            style={{ color: 'var(--text-muted)' }}
                        >
                            {loadingText}
                        </div>
                    }
                    error={
                        <div
                            className="py-6 text-center text-sm"
                            style={{ color: 'var(--danger)' }}
                        >
                            {errorText}
                        </div>
                    }
                    className={
                        horizontal
                            ? 'flex flex-row items-center gap-3 overflow-x-auto snap-x snap-mandatory pb-2 px-1'
                            : 'flex flex-col items-center gap-4'
                    }
                >
                    {Array.from({ length: pagesToRender }, (_, idx) => (
                        <LazyPageCard
                            key={`p_${idx + 1}`}
                            pageNumber={idx + 1}
                            numPages={numPages}
                            baseWidth={baseWidth}
                            maxBoxWidth={maxBoxWidth}
                            rotation={rotation}
                            horizontal={horizontal}
                            singlePage={singlePage}
                            eager={idx < 3}
                        />
                    ))}
                </Document>
            </div>
        );
    }
);
