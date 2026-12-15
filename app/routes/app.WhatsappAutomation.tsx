import { Text } from '@shopify/polaris';
import { useEffect, useState } from 'react';
import '../StartPage.css';
import { useLoaderData, useOutletContext } from '@remix-run/react';
import { useTranslation } from 'react-i18next';
import { authenticate } from '~/shopify.server';
import { isProPlanOrHigher } from '~/utils/plans';
import { normalizeSettingsMessageTemplates, REVIEW_REQUEST_DURATIONS } from '~/utils/messageTemplates';
import MessageSettingCard from '~/components/Settings/MessageSettingCard';
import SaveBarComponent from '~/components/SaveBarComponent';
import { manageOnboarding } from '~/lib/onboarding/common';

export const loader = async ({ request }: any) => {
    const { session } = await authenticate.admin(request);
    return { shop: session.shop };
};

// Every text draft the app sends. All except mainMessage live in the Firestore "settings" doc,
// the first (abandoned cart) message lives in "MainCustomMessage" and is sent over the "message" topic.
const proMessages = [
    { messageKey: "followUpMessage", textKey: "message", durationKey: "durationToSendFollowUpMessage", activatedKey: "isDurationToSendFollowUpMessageActivated", buttonType: "followUpMessageActivateButton", titleKey: "automation.followUpTitle", descriptionKey: "automation.followUpDescription", defaultDuration: "After 24 hours" },
    { messageKey: "orderConfirmationMessage", textKey: "orderConfirmation", durationKey: "durationToSendOrderConfirmation", defaultDuration: "After 10 min", activatedKey: "isOrderConfirmationActivated", buttonType: "orderConfirmationActivateButton", titleKey: "orderConfirmationTitle", descriptionKey: "settings.orderConfirmationDescription" },
    { messageKey: "fulfillmentMessage", textKey: "fulfillmentMessage", durationKey: "durationToSendFulfillment", defaultDuration: "After 10 min", activatedKey: "isFulfillmentMessageActivated", buttonType: "fulfillmentMessageActivateButton", titleKey: "fulfillmentMessageTitle", descriptionKey: "settings.fulfillmentMessageDescription" },
    { messageKey: "reviewRequestMessage", textKey: "reviewRequest", durationKey: "durationToSendReviewRequest", activatedKey: "isReviewRequestActivated", buttonType: "reviewRequestActivateButton", titleKey: "reviewRequestTitle", descriptionKey: "settings.reviewRequestDescription", defaultDuration: REVIEW_REQUEST_DURATIONS[0], hintKey: "settings.reviewRequestLinkHint" },
];

// The first (abandoned cart) message has no Pro gate. Its send time and on/off flag ("Schedule messages",
// previously on the Settings page) live in the Firestore "settings" doc; the flag defaults to on.
const firstMessageTiming = {
    durationKey: "durationToSendMessage",
    activatedKey: "isDurationToSendMessageActivated",
    buttonType: "durationToSendMessageActivateButton",
    defaultDuration: "After 10 min",
};

const sameMessage = (a: any, b: any) => a?.header === b?.header && a?.content === b?.content;

export default function WhatsappAutomation() {
    const { t } = useTranslation();
    const { shop }: any = useLoaderData();
    const { selectedPlanName, permissions }: any = useOutletContext();
    const isNotProPlan = !isProPlanOrHigher(selectedPlanName) && !isProPlanOrHigher(permissions?.manualPlan);

    const [settings, setSettings] = useState<any>({});
    const [saved, setSaved] = useState<any>({});
    // the whole Firestore settings doc, so the pub/sub message carries every setting like the Settings page sends
    const [rawSettings, setRawSettings] = useState<any>({});
    const [isLoading, setLoading] = useState(true);
    const [isSaving, setSaving] = useState<any>(null);
    const [activeButton, setActiveButton] = useState<string | null>(null);

    const dirty = () =>
        !sameMessage(settings.mainMessage, saved.mainMessage) ||
        settings[firstMessageTiming.durationKey] !== saved[firstMessageTiming.durationKey] ||
        proMessages.some(({ messageKey, durationKey }) =>
            !sameMessage(settings[messageKey], saved[messageKey]) || (durationKey && settings[durationKey] !== saved[durationKey]));

    useEffect(() => {
        if (isLoading) return;
        dirty() ? shopify.saveBar.show('automation-save-bar') : shopify.saveBar.hide('automation-save-bar');
    }, [settings, saved, isLoading]);

    useEffect(() => {
        if (!selectedPlanName) return;
        (async () => {
            try {
                const [settingsRes, mainRes] = await Promise.all([
                    fetch('/api/firestore?collectionName=settings').then(r => r.json()),
                    fetch('/api/getMainCustomMessage').then(r => r.json()),
                ]);
                const data = settingsRes?.data || {};
                const loaded: any = {
                    mainMessage: mainRes?.messageData || { header: "", content: "" },
                    [firstMessageTiming.durationKey]: data[firstMessageTiming.durationKey] || firstMessageTiming.defaultDuration,
                    [firstMessageTiming.activatedKey]: data[firstMessageTiming.activatedKey] ?? true,
                };
                for (const { messageKey, textKey, durationKey, activatedKey, defaultDuration } of proMessages) {
                    loaded[messageKey] = {
                        header: t(`settings.${textKey}HeadingText`),
                        content: t(`settings.${textKey}ContentText`),
                        ...data[messageKey],
                    };
                    if (durationKey) loaded[durationKey] = data[durationKey] || defaultDuration;
                    // Pro-only messages cannot stay active after a downgrade
                    loaded[activatedKey] = isNotProPlan ? false : Boolean(data[activatedKey]);
                }
                setRawSettings(data);
                const normalized = normalizeSettingsMessageTemplates(loaded);
                setSettings(normalized);
                setSaved(normalized);
            } catch (error) {
                console.log("error occured on loading automation messages", error);
            } finally {
                setLoading(false);
            }
        })();
    }, [selectedPlanName]);

    const post = (url: string, body: any) =>
        fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    const sendSettingsPubSub = async (data: any) => {
        const instanceData = await (await fetch('/api/getInstance')).json();
        await post('/api/sendPubSubData', {
            topicNames: ["settings"],
            message: {
                settings: data,
                greenAPIId: instanceData.instance.idInstance,
                storeId: instanceData.instance.shop,
                greenAPIKey: instanceData.instance?.apiTokenInstance,
                greenAPIUrl: instanceData.instance.apiUrl,
                provider: instanceData.instance?.provider,
            },
        });
    };

    // Saves the messages and their timings. saveSettings merges, so the language settings are untouched.
    const save = async (next: any) => {
        try {
            setSaving("doLoad");
            if (!sameMessage(next.mainMessage, saved.mainMessage)) {
                const res = await post('/api/saveMainCustomMessage', next.mainMessage);
                if (!res.ok) throw new Error("main message save failed");
                await post('/api/sendPubSubData', { message: next.mainMessage, topicNames: ['message'] });
                manageOnboarding({ data: { step1: { editMessage: true } }, shop });
            }
            const settingsData = normalizeSettingsMessageTemplates({
                [firstMessageTiming.durationKey]: next[firstMessageTiming.durationKey],
                [firstMessageTiming.activatedKey]: Boolean(next[firstMessageTiming.activatedKey]),
                ...Object.fromEntries(
                    proMessages.flatMap(({ messageKey, durationKey, activatedKey }) => [
                        [messageKey, next[messageKey]],
                        ...(durationKey ? [[durationKey, next[durationKey]]] : []),
                        [activatedKey, Boolean(next[activatedKey])],
                    ])),
            });
            const res = await (await post('/api/saveSettings', settingsData)).json();
            if (!res.success) throw new Error("settings save failed");
            const fullSettings = { ...rawSettings, ...settingsData };
            await sendSettingsPubSub(fullSettings);
            setRawSettings(fullSettings);
            setSaved(next);
            shopify.toast.show(t("global.toastMessage.successSettingsSaved"));
            return true;
        } catch (error) {
            console.log("error occured on save", error);
            shopify.toast.show(t("global.toastMessage.faliedSettingsSaved"));
            return false;
        } finally {
            setSaving(null);
        }
    };

    const handleActivateButton = async (buttonType: string) => {
        const entry = [firstMessageTiming, ...proMessages].find((m) => m.buttonType === buttonType);
        if (!entry) return;
        setActiveButton(buttonType);
        // Toggle applies to what is already saved so unsaved text edits are not published by accident.
        const next = { ...saved, [entry.activatedKey]: !saved[entry.activatedKey] };
        // only the flag changes in the editor, unsaved text stays as typed
        if (await save(next)) setSettings((p: any) => ({ ...p, [entry.activatedKey]: next[entry.activatedKey] }));
        setActiveButton(null);
    };

    const durationOptions = [
        { label: t("settings.messageDurationLable24Hours"), value: 'After 24 hours' },
        { label: t("settings.messageDurationLable48Hours"), value: 'After 48 hours' },
    ];
    const minuteOptions = [10, 15, 20, 25, 30, 60].map((m) => ({ label: t(`settings.durationLable${m}Min`), value: `After ${m} min` }));
    const reviewDurationOptions = REVIEW_REQUEST_DURATIONS.map((value, index) => ({
        label: t(`settings.messageDurationLable${[7, 14, 30][index]}Days`),
        value,
    }));

    const cardProps = {
        t,
        isSettingsLoading: isLoading,
        isMessageLoading: isLoading,
        settings,
        setSettings,
        loading: { activeButton },
        handleActivateButton,
        isDisabled: isNotProPlan,
        durationDescription: t("settings.messageBoxDurationDescription"),
        bare: true,
        bareClassName: "bg-white rounded-xl border border-[#e3e3e3] mb-3 md:mb-0 md:pb-6 md:bg-transparent md:rounded-none md:border-0",
    };

    return (
        <div className="body">
            <div className='start_page'>
                <div className='start_main_container setting-page-wrap'>
                    <div className='hidden md:block settings-title mb-4'>
                        <Text variant="headingLg" as="h5">{t('automation.title')}</Text>
                    </div>
                    {/* mobile header: General, title, subtitle stacked */}
                    <div className='md:hidden mb-2'>
                        <p className="text-[13px] font-semibold text-[#616161]">{t('automation.general')}</p>
                        <Text variant="headingLg" as="h5">{t('automation.title')}</Text>
                        <p className="text-[13px] text-[#616161] mt-1">{t('automation.subtitle')}</p>
                    </div>
                    <div className='setting_cart_wrap'>
                        <div className='hidden md:block start_main_container_sub_heading setting-cart-left'>
                            <p className="text-[13px] font-semibold mb-[6px]">{t('automation.general')}</p>
                            <p className="text-[13px]">{t('automation.subtitle')}</p>
                        </div>
                        {/* own full-width column: `setting-block` is restyled as a flex row by the AI chatbot page CSS */}
                        <div className='w-full min-w-0 flex-1'>
                            <div className="w-full md:bg-white md:rounded-xl md:border md:border-[#e3e3e3] md:p-4">
                                <MessageSettingCard
                                    {...cardProps}
                                    isDisabled={false}
                                    title={t("dashboard.messageBoxTitle")}
                                    description=""
                                    availableOn=""
                                    messageKey="mainMessage"
                                    durationKey={firstMessageTiming.durationKey}
                                    durationOptions={minuteOptions}
                                    durationTitle={t("settings.scheduleMessages")}
                                    durationDescription={t("settings.scheduleMessagesDescription")}
                                    durationActivatedKey={firstMessageTiming.activatedKey}
                                    durationButtonType={firstMessageTiming.buttonType}
                                    hint={t("automation.recommendation")}
                                />
                                {proMessages.map(({ messageKey, durationKey, activatedKey, buttonType, titleKey, descriptionKey, hintKey }) => (
                                    <MessageSettingCard
                                        key={messageKey}
                                        {...cardProps}
                                        title={t(titleKey.includes(".") ? titleKey : `settings.${titleKey}`)}
                                        description={t(descriptionKey)}
                                        messageKey={messageKey}
                                        durationKey={durationKey}
                                        durationOptions={messageKey === "reviewRequestMessage" ? reviewDurationOptions : messageKey === "followUpMessage" ? durationOptions : minuteOptions}
                                        durationDescription={t(messageKey === "followUpMessage" ? "settings.messageBoxDurationDescription" : "settings.messageSendTimeDescription")}
                                        activatedKey={activatedKey}
                                        buttonType={buttonType}
                                        hint={hintKey ? t(hintKey) : undefined}
                                    />
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
                <SaveBarComponent
                    onSave={() => save(settings)}
                    isLoading={isSaving}
                    onDiscard={() => { setSettings(saved); shopify.saveBar.hide('automation-save-bar'); }}
                    saveText={t("settings.messageBoxSaveButton")}
                    discardText="Discard"
                    variant="primary"
                    id="automation-save-bar"
                />
            </div>
        </div>
    );
}
