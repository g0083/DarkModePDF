import React, { memo, useEffect, useState } from 'react';
import { Document, Page } from 'react-pdf';

interface PdfPreviewProps {
    url: string;
    singlePage?: boolean;
    loadingText: string;
    errorText: string;
}

export const PdfPreview: React.FC<PdfPreviewProps> = memo(
    ({ url, singlePage = false, loadingText, errorText }) => {
        const [numPages, setNumPages] = useState(0);
        const [containerWidth, setContainerWidth] = useState(() =>
            Math.min(640, typeof window !== 'undefined' ? window.innerWidth - 48 : 600)
        );

        useEffect(() => {
            const onResize = () => {
                setContainerWidth(Math.min(640, window.innerWidth - 48));
            };
            window.addEventListener('resize', onResize);
            return () => window.removeEventListener('resize', onResize);
        }, []);

        const pagesToRender = singlePage ? (numPages > 0 ? 1 : 0) : numPages;

        return (
            <div className="flex flex-col items-center gap-4 w-full">
                <Document
                    file={url}
                    onLoadSuccess={({ numPages: count }) => setNumPages(count)}
                    loading={
                        <div className="py-10 text-sm animate-pulse" style={{ color: 'var(--text-muted)' }}>
                            {loadingText}
                        </div>
                    }
                    error={
                        <div className="py-6 text-sm" style={{ color: 'var(--danger)' }}>
                            {errorText}
                        </div>
                    }
                    className="flex flex-col items-center gap-4"
                >
                    {Array.from({ length: pagesToRender }, (_, idx) => (
                        <div
                            key={`p_${idx + 1}`}
                            className="relative rounded-xl overflow-hidden border shadow-sm"
                            style={{ borderColor: 'var(--border)' }}
                        >
                            <Page
                                pageNumber={idx + 1}
                                width={singlePage ? Math.min(420, containerWidth) : containerWidth}
                                renderTextLayer={false}
                                renderAnnotationLayer={false}
                                loading=""
                            />
                            {!singlePage && (
                                <div className="absolute top-2 right-2 bg-black/70 text-white text-[11px] font-semibold px-2 py-0.5 rounded-md">
                                    {idx + 1} / {numPages}
                                </div>
                            )}
                        </div>
                    ))}
                </Document>
            </div>
        );
    }
);
