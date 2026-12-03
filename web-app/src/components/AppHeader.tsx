import React from 'react';
import { Icons } from './Icons';

interface AppHeaderProps {
    title: string;
    subtitle?: string;
    onBack?: () => void;
    backLabel?: string;
    rightSlot?: React.ReactNode;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
    title,
    subtitle,
    onBack,
    backLabel,
    rightSlot,
}) => {
    return (
        <header
            className="sticky top-0 z-30 border-b backdrop-blur-md"
            style={{
                backgroundColor: 'color-mix(in srgb, var(--bg) 90%, transparent)',
                borderColor: 'var(--border)',
            }}
        >
            <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
                <div className="min-w-[76px] flex items-center justify-start">
                    {onBack ? (
                        <button
                            type="button"
                            onClick={onBack}
                            aria-label={backLabel || 'Back'}
                            className="h-10 px-3 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
                            style={{
                                backgroundColor: 'var(--surface)',
                                borderColor: 'var(--border)',
                                color: 'var(--text)',
                            }}
                        >
                            <Icons.ArrowBack className="w-4 h-4 shrink-0" />
                            {backLabel ? <span>{backLabel}</span> : null}
                        </button>
                    ) : null}
                </div>

                <div className="flex-1 min-w-0 text-center">
                    <h1
                        className="text-base font-bold tracking-tight truncate"
                        style={{ color: 'var(--text)' }}
                    >
                        {title}
                    </h1>
                    {subtitle ? (
                        <p
                            className="text-[11px] font-medium truncate mt-0.5"
                            style={{ color: 'var(--text-muted)' }}
                        >
                            {subtitle}
                        </p>
                    ) : null}
                </div>

                <div className="min-w-[76px] flex items-center justify-end">
                    {rightSlot ? rightSlot : null}
                </div>
            </div>
        </header>
    );
};
