import React from 'react';
import { Icons } from './Icons';

interface AppHeaderProps {
    title: string;
    subtitle?: string;
    onBack?: () => void;
    backIcon?: 'arrow' | 'home';
    rightSlot?: React.ReactNode;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
    title,
    subtitle,
    onBack,
    backIcon = 'arrow',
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
            <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-[44px] flex items-center justify-start">
                    {onBack ? (
                        <button
                            type="button"
                            onClick={onBack}
                            aria-label="Back"
                            className="w-11 h-11 rounded-xl border flex items-center justify-center transition-colors"
                            style={{
                                backgroundColor: 'var(--surface)',
                                borderColor: 'var(--border)',
                                color: 'var(--text)',
                            }}
                        >
                            {backIcon === 'home' ? (
                                <Icons.Home className="w-5 h-5" />
                            ) : (
                                <Icons.ArrowBack className="w-5 h-5" />
                            )}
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

                <div className="min-w-[44px] flex items-center justify-end">
                    {rightSlot ? rightSlot : null}
                </div>
            </div>
        </header>
    );
};
