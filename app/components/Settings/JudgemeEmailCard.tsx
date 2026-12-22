import { Badge, Banner, BlockStack, Button, Card, InlineStack, Text, Thumbnail } from '@shopify/polaris';
import { useCallback, useEffect, useState } from 'react';

// "Judge.me Email" card on the Settings page: connect / disconnect CartKeeper to Judge.me Email (OAuth).
// Separate from the old Judge.me Reviews toggle (commented out in SettingsSection).
export default function JudgemeEmailCard({ t }: any) {
    const [status, setStatus] = useState<string>('loading');
    const [configured, setConfigured] = useState(true);
    const [isBusy, setBusy] = useState(false);

    const fetchStatus = useCallback(async () => {
        try {
            const response = await fetch('/api/judgeme/connection');
            const data = await response.json();
            setConfigured(!!data?.configured);
            setStatus(data?.status || 'not_connected');
        } catch (error) {
            console.log('error on judgeme fetchStatus', error);
            setStatus('not_connected');
        }
    }, []);

    useEffect(() => {
        fetchStatus();
        // the merchant approves in a new tab: refresh when they come back
        const onFocus = () => fetchStatus();
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
    }, [fetchStatus]);

    const post = (intent: string) =>
        fetch('/api/judgeme/connection', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ intent }),
        }).then((r) => r.json());

    const connect = async () => {
        // open the tab during the click so the browser doesn't block it, then send it to Judge.me
        const newTab = window.open('', '_blank');
        setBusy(true);
        try {
            const data = await post('connect');
            if (data?.success && data?.authorizeUrl) {
                if (newTab) newTab.location.href = data.authorizeUrl;
                else window.open(data.authorizeUrl, '_blank');
            } else {
                newTab?.close();
                shopify.toast.show(t('settings.judgemeEmail.connectError'), { isError: true });
            }
        } catch (error) {
            newTab?.close();
            shopify.toast.show(t('settings.judgemeEmail.connectError'), { isError: true });
        } finally {
            setBusy(false);
        }
    };

    const disconnect = async () => {
        setBusy(true);
        try {
            const data = await post('disconnect');
            if (data?.success) {
                setStatus('not_connected');
                shopify.toast.show(t('settings.judgemeEmail.disconnected'));
            } else {
                shopify.toast.show(t('settings.judgemeEmail.disconnectError'), { isError: true });
            }
        } finally {
            setBusy(false);
        }
    };

    const isConnected = status === 'connected';
    const badge =
        status === 'connected' ? <Badge tone="success">{t('settings.judgemeEmail.statusConnected')}</Badge>
            : status === 'disabled' ? <Badge tone="warning">{t('settings.judgemeEmail.statusDisabled')}</Badge>
                : status === 'revoked' ? <Badge tone="critical">{t('settings.judgemeEmail.statusRevoked')}</Badge>
                    : null;

    return (
        <Card roundedAbove="sm">
            <div className="p-4">
                <BlockStack gap="400">
                    <InlineStack wrap={false} gap="400" blockAlign="center">
                        <Thumbnail source="/images/judgemeLogo.webp" alt="Judge.me logo" size="small" />
                        <div>
                            <Text as="p" variant="bodyLg" fontWeight="bold">
                                {t('settings.judgemeEmail.title')}
                                {badge && <span className="pl-2">{badge}</span>}
                            </Text>
                            <Text as="p" variant="bodyLg">{t('settings.judgemeEmail.description')}</Text>
                        </div>
                    </InlineStack>
                    {status === 'disabled' && (
                        <Banner tone="warning"><Text as="p">{t('settings.judgemeEmail.disabledBanner')}</Text></Banner>
                    )}
                    {status === 'revoked' && (
                        <Banner tone="critical"><Text as="p">{t('settings.judgemeEmail.revokedBanner')}</Text></Banner>
                    )}
                    {!configured && (
                        <Banner tone="info"><Text as="p">{t('settings.judgemeEmail.notConfigured')}</Text></Banner>
                    )}
                    <div className="flex justify-end">
                        {isConnected || status === 'disabled' ? (
                            <Button variant="primary" tone="critical" size="large" loading={isBusy} onClick={disconnect}>
                                {t('settings.judgemeEmail.disconnect')}
                            </Button>
                        ) : (
                            <Button variant="primary" size="large" loading={isBusy || status === 'loading'} disabled={!configured} onClick={connect}>
                                {status === 'revoked' ? t('settings.judgemeEmail.reconnect') : t('settings.judgemeEmail.connect')}
                            </Button>
                        )}
                    </div>
                </BlockStack>
            </div>
        </Card>
    );
}
