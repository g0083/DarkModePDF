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
        const docKey = `${url}_${password || ''}`;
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
        const isQuarterTurn = rotation === 90 || rotation === 270;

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
                    key={`${url}_${password || ''}`}
                    file={url}
                    onLoadSuccess={({ numPages: count }) => {
                        setNumPages(count);
                        setIsLocked(false);
                    }}
                    onPassword={(callback) => {
                        if (password && !triedPasswordRef.current) {
                            triedPasswordRef.current = true;
                            callback(password);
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
                        <div
                            key={`p_${idx + 1}_${rotation}`}
                            className={`relative rounded-xl overflow-hidden border shadow-sm shrink-0 ${
                                horizontal ? 'snap-center flex items-center justify-center' : ''
                            }`}
                            style={{
                                borderColor: 'var(--border)',
                                backgroundColor: 'var(--surface-elevated)',
                                minHeight: horizontal ? 260 : undefined,
                            }}
                        >
                            <Page
                                pageNumber={idx + 1}
                                width={
                                    horizontal
                                        ? isQuarterTurn
                                            ? Math.round(horizontalPageWidth * 0.82)
                                            : horizontalPageWidth
                                        : singlePage
                                          ? Math.min(420, containerWidth)
                                          : containerWidth
                                }
                                rotate={rotation || undefined}
                                renderTextLayer={false}
                                renderAnnotationLayer={false}
                                loading=""
                            />
                            {!singlePage && (
                                <div className="absolute top-2 right-2 bg-black/75 text-white text-[11px] font-bold px-2 py-0.5 rounded-full">
                                    {idx + 1} / {numPages}
                                </div>
                            )}
                            {rotation !== 0 && (
                                <div
                                    className="absolute top-2 left-2 text-[11px] font-bold px-2 py-0.5 rounded-full"
                                    style={{
                                        backgroundColor: 'var(--accent)',
                                        color: 'var(--accent-on)',
                                    }}
                                >
                                    +{rotation}°
                                </div>
                            )}
                        </div>
                    ))}
                </Document>
            </div>
        );
    }
);
