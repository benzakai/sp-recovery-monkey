import { Button, Card, Spinner } from '@shopify/polaris';
import { useEffect, useState } from 'react';
import AlienSVG from '~/components/SVGs/AlienSVG';
import WhatsappTest from '~/components/WelcomPage/WhatsappTest/WhatsappTest';
import { manageOnboarding } from '~/lib/onboarding/common';

// "Get CartKeeper QR code" + "Test WhatsApp message" blocks of the Settings page.
// The connection logic is the same one the dashboard used (QR polling, instance status, disconnect).
export default function ConnectAndTestCards({ shop, t }: any) {
    const [instance, setInstance] = useState<any>({});
    const [qrCode, setQRCode] = useState('');
    const [stateInstance, setStateInstance] = useState('');
    const [isInstanceDataLoading, setInstanceDataLoading] = useState(true);
    const [isShowConnectionStatus, setShowConnectionStatus] = useState(false);
    const [isDisBtnLoading, setDisBtnLoading] = useState(false);

    useEffect(() => {
        fetchSettings();
        fetchDataAndFetchQR();
    }, []);

    useEffect(() => {
        let intervalId: any;
        if (stateInstance !== 'authorized' && instance?.apiUrl && instance?.idInstance && instance?.apiTokenInstance) {
            intervalId = setInterval(fetchQR, 3000);
        }
        return () => intervalId && clearInterval(intervalId);
    }, [stateInstance, instance]);

    const postJson = (url: string, body: any) =>
        fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    const fetchSettings = async () => {
        try {
            const response = await fetch('/api/firestore?collectionName=settings');
            const responsedata = await response.json();
            if (Object.keys(responsedata.data).length) {
                setStateInstance(responsedata?.data?.greenApiInstanceStatus || '');
            }
        } catch (error) {
            console.log('error on fetchSettings', error);
        }
    };

    const updateGreenApiInstanceStatus = async (status: string) => {
        setStateInstance(status);
        try {
            await postJson('/api/manageInstanceStatus', { newGreenApiInstanceStatus: status });
        } catch (error) {
            console.error('Error occurred on updateGreenApiInstanceStatus:', error);
        }
    };

    const savePubSubAndDBData = async ({ url, id, token, provider }: any) => {
        try {
            const phoneResponse = await postJson('/api/fetchPhoneNumber', { url, id, token, provider });
            const phoneNumberData = await phoneResponse.json();
            const updatedData = {
                greenAPIId: id,
                storeId: phoneNumberData?.storeId,
                phoneNumber: phoneNumberData?.reponseData?.phone,
                greenAPIKey: token,
                greenAPIUrl: url,
                provider,
            };
            await postJson('/api/sendPubSubData', { message: updatedData, topicNames: ['message'] });
            await postJson('/api/firestore', {
                collectionName: 'ConnectPagedata',
                documentName: `${updatedData.storeId}`,
                data: updatedData,
            });
        } catch (error) {
            console.log('error occured on savePubSubAndDBData ', error);
        }
    };

    const fetchQR = async () => {
        try {
            const response = await postJson('/api/fetchQR', {});
            if (!response.ok) return;
            const data = await response.json();
            const resolvedInstance = data.instance;
            if (!resolvedInstance) return;
            setInstance((previous: any) =>
                previous?.idInstance === resolvedInstance.idInstance &&
                    previous?.apiUrl === resolvedInstance.apiUrl &&
                    previous?.apiTokenInstance === resolvedInstance.apiTokenInstance &&
                    previous?.provider === resolvedInstance.provider
                    ? previous
                    : resolvedInstance
            );
            if (data?.error?.includes('is deleted')) {
                window.location.reload();
            }
            if (data.qrData?.type === 'qrCode' && data.qrData?.message) {
                setQRCode(`data:image/png;base64,${data.qrData.message}`);
                updateGreenApiInstanceStatus('notAuthorized');
                manageOnboarding({ data: { step1: { connectWhatsapp: false } }, shop });
            } else if (data.qrData?.type === 'alreadyLogged') {
                updateGreenApiInstanceStatus('authorized');
                manageOnboarding({ data: { step1: { connectWhatsapp: true } }, shop });
                savePubSubAndDBData({
                    url: resolvedInstance.apiUrl,
                    id: resolvedInstance.idInstance,
                    token: resolvedInstance.apiTokenInstance,
                    provider: resolvedInstance.provider,
                });
            }
        } catch (error) {
            console.error('error', error);
        }
    };

    const getFireData = async () => {
        try {
            const response = await fetch('/api/getInstance');
            const data = await response.json();
            if (!response.ok || !data.instance) {
                throw new Error(data.error || 'Failed to load WhatsApp connection');
            }
            const instanceData = data.instance;
            setInstance(instanceData);
            const stateResponse = await postJson('/api/getInstanceStatus', {
                url: instanceData.apiUrl,
                id: instanceData.idInstance,
                token: instanceData.apiTokenInstance,
            });
            const stateInstanceData = await stateResponse.json();
            if (stateInstanceData?.responseData?.stateInstance == 'notAuthorized') {
                await fetch('/api/deleteConnectpageFire');
            }
            return { url: instanceData.apiUrl, id: instanceData.idInstance, token: instanceData.apiTokenInstance };
        } catch (error) {
            console.log('got error on getFireData', error);
            return {} as any;
        }
    };

    const fetchDataAndFetchQR = async () => {
        try {
            const { url, id, token }: any = await getFireData();
            if (url && id && token) {
                await fetchQR();
            } else {
                console.error('Missing URL, ID, or Token');
            }
        } finally {
            setInstanceDataLoading(false);
        }
    };

    const disconnectInstance = async () => {
        try {
            setDisBtnLoading(true);
            const response = await fetch('/api/disconnectInstance', {
                method: 'POST',
                body: JSON.stringify({
                    url: instance?.apiUrl,
                    id: instance?.idInstance,
                    token: instance?.apiTokenInstance,
                    isDeleteFromDB: false,
                }),
            });
            if (response.ok) {
                updateGreenApiInstanceStatus('notAuthorized');
                setQRCode('');
                // Re-resolve after logout so a legacy store gets its Greener QR immediately.
                await fetchDataAndFetchQR();
            }
        } catch (error) {
            console.log('error occured on disconnectInstance', error);
        } finally {
            setDisBtnLoading(false);
        }
    };

    const handleShowConnectionClick = () => {
        if (isInstanceDataLoading) {
            shopify.toast.show(t('global.toastMessage.loadingConnection'));
        } else {
            setShowConnectionStatus(true);
        }
    };

    return (
        <Card roundedAbove="sm">
            <div className="flex flex-col lg:flex-row gap-4 lg:gap-10 p-2">
                <div className="w-full lg:w-5/12">
                    <p className="text-[13px] font-semibold text-center lg:text-left">{t('dashboard.getQr')}</p>
                    {isShowConnectionStatus && stateInstance === 'authorized' ? (
                        <>
                            <div className="flex justify-center mt-6"><AlienSVG /></div>
                            <p className="text-center text-[13px] mt-4">{t('dashboard.getQrDescription')}</p>
                            <div className="mt-6 flex justify-center">
                                <Button
                                    onClick={disconnectInstance}
                                    disabled={isDisBtnLoading}
                                    loading={isDisBtnLoading}
                                    variant="primary"
                                    size="large"
                                >
                                    {t('dashboard.disconnectButtonText')}
                                </Button>
                            </div>
                        </>
                    ) : isShowConnectionStatus ? (
                        <>
                            <div className="flex justify-center">
                                <div className="w-[200px]">
                                    {qrCode ? (
                                        <img className="max-w-full h-auto mt-6 mx-auto" src={qrCode} alt="QR Code" />
                                    ) : (
                                        <div className="flex justify-center mt-24 mb-16">
                                            <Spinner accessibilityLabel="Loading QR code" size="small" />
                                        </div>
                                    )}
                                </div>
                            </div>
                            <p className="text-center text-[13px] font-semibold mt-8">{t('dashboard.qrDescription')}</p>
                        </>
                    ) : (
                        <>
                            <div className="flex justify-center mt-6"><AlienSVG /></div>
                            <p className="text-center text-[13px] mt-4">{t('settings.qrCardDescription')}</p>
                            <div className="mt-6 flex justify-center">
                                <Button variant="primary" size="large" fullWidth onClick={handleShowConnectionClick}>
                                    {t('settings.qrCardButton')}
                                </Button>
                            </div>
                        </>
                    )}
                </div>
                <div className="border-l hidden lg:block"></div>
                <div className="border-t lg:hidden"></div>
                <div className="w-full lg:w-6/12">
                    <WhatsappTest shop={shop} t={t} page="settings" message={null} />
                </div>
            </div>
        </Card>
    );
}
