import { useEffect } from 'react';
import { AdsWebConfig } from '../AdsWebConfig';

interface AdBannerProps {
    slot: string;
    format?: 'auto' | 'fluid' | 'rectangle';
    style?: React.CSSProperties;
    className?: string;
    responsive?: boolean;
}

const AdBanner = ({ slot, format = 'auto', style, className, responsive = true }: AdBannerProps) => {
    useEffect(() => {
        try {
            // @ts-expect-error adsbygoogle is injected globally by AdSense script
            (window.adsbygoogle = window.adsbygoogle || []).push({});
        } catch (e) {
            console.error('AdSense error:', e);
        }
    }, []);

    return (
        <div className={`ad-container ${className || ''}`} style={style}>
            <ins
                className="adsbygoogle"
                style={{ display: 'block', ...style }}
                data-ad-client={AdsWebConfig.publisherId}
                data-ad-slot={slot}
                data-ad-format={format}
                data-full-width-responsive={responsive ? 'true' : 'false'}
            />
        </div>
    );
};

export default AdBanner;
