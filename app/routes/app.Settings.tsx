import { Icon, Select, Text } from '@shopify/polaris';
import { useEffect, useState } from 'react';
import '../StartPage.css';
import { useLoaderData, useSubmit, useActionData, useOutletContext } from '@remix-run/react';
import { authenticate } from "../shopify.server";
import { downgradeToFree, isTestStore as isTestShop } from '~/services/downgradeToFree.server';
import { trialDaysFor } from '~/services/planTrial.server';
import { isProPlanOrHigher } from '~/utils/plans';
import { normalizeSettingsMessageTemplates, REVIEW_REQUEST_DURATIONS } from '~/utils/messageTemplates';
import {
    LanguageFilledIcon
} from '@shopify/polaris-icons';
import db from '../db.server';
import { useTranslation } from 'react-i18next';
import PlanSection from '~/components/Settings/PlanSection';
import SettingsSection from '~/components/Settings/SettingsSection';
import ConnectAndTestCards from '~/components/Settings/ConnectAndTestCards';
import SaveBarComponent from '~/components/SaveBarComponent';
import TopSaleBanner from '~/components/global/TopSaleBanner';


export const action = async ({ request }: any) => {
    const formData = await request.formData();
    const { billing, session, admin } = await authenticate.admin(request);
    const actionType = formData.get("actionType");
    const selectedAppLanugage = formData.get("selectedAppLanugage");
    const planName = formData.get("planName");
    let savedLanguage;
    const isTestStore = isTestShop(session.shop);

    if (actionType === "languageChange") {
        const existingLanguage = await db.appLanguages.findUnique({
            where: {
                shop: session.shop,
            },
        });
        if (existingLanguage) {
            savedLanguage = await db.appLanguages.update({
                where: {
                    shop: session.shop,
                },
                data: {
                    language: selectedAppLanugage,
                },
            });
        } else {
            savedLanguage = await db.appLanguages.create({
                data: {
                    language: selectedAppLanugage,
                    shop: session.shop,
                },
            });
        }
    } else if (actionType === "planChange") {
        if (planName === "Free") {
            try {
                await downgradeToFree(billing, session.shop);
            } catch (error) {
                console.error(`[planChange] Downgrade to Free failed for ${session.shop}`, error);
                return { success: false, planName };
            }
        } else {
            // same trial rule as every other plan page: 7 days on the store's first paid plan only
            const trialDays = await trialDaysFor(admin);
            const okay = await billing.require({
                plans: [planName],
                isTest: isTestStore,
                onFailure: async () => billing.request({
                    plan: planName,
                    isTest: isTestStore,
                    trialDays
                }),
            });
        }
    }

    return { success: true, planName, savedAppLangnuage: savedLanguage?.language };
};

export const loader = async ({ request }: any) => {
    const { session, admin } = await authenticate.admin(request);
    const languageData = await db.appLanguages.findUnique({
        where: {
            shop: session.shop
        }
    })
    const trialEligible = (await trialDaysFor(admin)) > 0;
    return { userSelectedLanguage: languageData?.language || "en", shop: session.shop, trialEligible };
}

const languages = ['English', 'Español', 'العربية', 'Português', 'Deutsch', 'Français', 'Italiano']

// Pro messages sent by the external WhatsApp service, saved the same way as followUpMessage.
// order confirmation and fulfillment are sent right away, so they have no durationKey and no send time is saved for them
const proMessageSettings = [
    { messageKey: "orderConfirmationMessage", activatedKey: "isOrderConfirmationActivated", buttonType: "orderConfirmationActivateButton", textKey: "orderConfirmation" },
    { messageKey: "fulfillmentMessage", activatedKey: "isFulfillmentMessageActivated", buttonType: "fulfillmentMessageActivateButton", textKey: "fulfillmentMessage" },
    { messageKey: "reviewRequestMessage", durationKey: "durationToSendReviewRequest", activatedKey: "isReviewRequestActivated", buttonType: "reviewRequestActivateButton", textKey: "reviewRequest" },
];

const automationOnlyKeys = ["durationToSendOrderConfirmation", "durationToSendFulfillment"];

function areSettingsEqual(a: any, b: any) {
    if (a.durationToSendMessage !== b.durationToSendMessage) return false;
    if (a.durationToSendFollowUpMessage !== b.durationToSendFollowUpMessage) return false;
    if (JSON.stringify(a.preferredLanguages) !== JSON.stringify(b.preferredLanguages)) return false;
    if (
        a.followUpMessage?.header !== b.followUpMessage?.header ||
        a.followUpMessage?.content !== b.followUpMessage?.content
    ) return false;
    for (const { messageKey, durationKey } of proMessageSettings) {
        if (durationKey && a[durationKey] !== b[durationKey]) return false;
        if (
            a[messageKey]?.header !== b[messageKey]?.header ||
            a[messageKey]?.content !== b[messageKey]?.content
        ) return false;
    }
    return true;
}

const Settings = () => {
    const { i18n, t } = useTranslation()
    const [planName, setPlanName] = useState('not set');
    const [isLoadingPlanButton, setLoadingPlanButton] = useState(null)
    const submit = useSubmit();
    const [loadingPage, setLoadingPage] = useState(true)
    const loaderData: any = useLoaderData()
    const actionData: any = useActionData()
    const [isSettingsLoading, setSettingsLoading] = useState(true);
    const [isSaveButtonLoading, setSaveButtonLoading] = useState<any>(null)
    const [settings, setSettings] = useState<any>({
        durationToSendMessage: "After 24 hours",
        notificationStatus: new Boolean(true).toString(),
        preferredLanguages: ['English'],
        followUpMessage: {
            header: t("settings.messageHeadingText"),
            content: t("settings.messageContentText")
        },
        durationToSendFollowUpMessage: "After 10 min",
        selectedLanguage: "en",
        isDurationToSendMessageActivated: true,
        isSelectedLanguageActivated: false,
        isDurationToSendFollowUpMessageActivated: false,
        ...Object.fromEntries(proMessageSettings.flatMap(({ messageKey, durationKey, activatedKey, textKey }) => [
            [messageKey, {
                header: t(`settings.${textKey}HeadingText`),
                content: t(`settings.${textKey}ContentText`)
            }],
            ...(durationKey ? [[durationKey, REVIEW_REQUEST_DURATIONS[0]]] : []),
            [activatedKey, false],
        ]))
        // judgeme: "no"
    });
    const [compareSettings, setCompareSettings] = useState(settings);
    const [loading, setLoading]: any = useState({
        saveButton: false,
        saveMessageButton: false,
        activeButton: null
        // judgemeButtonLoading: false
    })
    const [languageSearchValue, setLanguageSearchValue] = useState('');
    const [isMessageLoading, setMessageLoading] = useState(true)
    const { selectedPlanName, setSelectedPlanName, permissions }: any = useOutletContext()
    const activateButtons: { [key: string]: keyof typeof settings } = {
        followUpMessageActivateButton: 'isDurationToSendFollowUpMessageActivated',
        durationToSendMessageActivateButton: 'isDurationToSendMessageActivated',
        languageSelectActivateButton: 'isSelectedLanguageActivated',
        ...Object.fromEntries(proMessageSettings.map(({ buttonType, activatedKey }) => [buttonType, activatedKey])),
    };

    useEffect(() => {
        if (!areSettingsEqual(settings, compareSettings)) {
            shopify.saveBar.show('settings-save-bar');
        } else {
            shopify.saveBar.hide('settings-save-bar');
        }
    }, [settings, compareSettings]);

    useEffect(() => {
        if (actionData?.success) {
            if (actionData?.planName === "Free") {
                setLoadingPlanButton(null)
                setPlanName(actionData?.planName)
                setSelectedPlanName?.("Free")
                shopify.toast.show(t("global.toastMessage.downgradedToFree"))
            } else if (actionData?.savedAppLangnuage) {
                i18n.changeLanguage(actionData?.savedAppLangnuage)
                handleSaveSettings({ ...settings })
                // shopify.toast.show(t("global.toastMessage.languageChangeSuccess"))
            }
        } else if (actionData?.success === false && actionData?.planName === "Free") {
            setLoadingPlanButton(null)
            shopify.toast.show(t("global.toastMessage.planChangeFailed"), { isError: true })
        }
    }, [actionData])

    useEffect(() => {
        if (loaderData) {
            setSettings((p: any) => ({ ...p, selectedLanguage: loaderData.userSelectedLanguage }))
            setCompareSettings((p: any) => ({ ...p, selectedLanguage: loaderData.userSelectedLanguage }))
        }
    }, [loaderData])

    const handlePlanSelect = (planName: any) => {
        setLoadingPlanButton(planName)
        const formData = new FormData();
        formData.append("planName", planName);
        formData.append("actionType", "planChange");
        submit(formData, { method: "post" });
    };

    const fetchSettings = async () => {
        try {
            const response = await fetch('/api/firestore?collectionName=settings', {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                },
            });
            const responsedata = await response.json();
            // console.log("responsedata", responsedata);

            if (Object.keys(responsedata.data).length) {
                return responsedata.data;
            } else {
                const responseSave: any = await fetch('/api/saveSettings', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        durationToSendMessage: "After 10 min",
                        notificationStatus: new Boolean(true).toString(),
                        followUpMessage: {
                            header: "Hi [Customer’s Name]",
                            content: "This is Danny. I just wanted to make sure you managed to complete your order.\nIf not, you can easily finish it here:\n\n👉 [link to abandon cart recovery]\n\nIf you have any questions, feel free to reply here. Either I or someone from the team will get back to you as soon as possible.\n\nWishing you a lovely day,\nDanny\nTeam [Store Name]"
                        },
                        preferredLanguages: ['English'],
                        durationToSendFollowUpMessage: 'After 24 hours',
                        selectedLanguage: "en",
                        isDurationToSendMessageActivated: true,
                        isSelectedLanguageActivated: false,
                        isDurationToSendFollowUpMessageActivated: false
                        // judgeme: false
                    }),
                });
                const responseSaveData = await responseSave.json();
                // console.log("responseSaveData", responseSaveData);
                return responseSaveData.data
            }
        } catch (error) {
            console.log("error on fetchSettings", error);
        } finally {
            setSettingsLoading(false)
            setMessageLoading(false)
        }
    };

    const getFireData = async () => {
        const settingsData = await fetchSettings()
        // console.log("settingsData", settingsData);
        if (settingsData) {
            const mergedSettings = (prev: any) => {
                const updated = {
                    ...prev,
                    ...settingsData,
                    selectedLanguage: prev.selectedLanguage,
                    followUpMessage: {
                        ...prev.followUpMessage,
                        ...settingsData?.followUpMessage,
                    },
                    ...Object.fromEntries(proMessageSettings.map(({ messageKey }) => [messageKey, {
                        ...prev[messageKey],
                        ...settingsData?.[messageKey],
                    }]))
                };

                const isDowngraded =
                    !isProPlanOrHigher(selectedPlanName) && !isProPlanOrHigher(permissions?.manualPlan)
                if (isDowngraded) {
                    updated.isSelectedLanguageActivated = false;
                    updated.isDurationToSendFollowUpMessageActivated = false;
                    proMessageSettings.forEach(({ activatedKey }) => { updated[activatedKey] = false; });
                }

                return updated;
            };

            setSettings((prev: any) => normalizeSettingsMessageTemplates(mergedSettings(prev)));
            // The message texts are edited on the WhatsApp Recovery Automation page now, so compare
            // normalized against normalized: legacy tokens alone must not open the Save bar here.
            // (saveSettings and sendPubSubData normalize again on every save.)
            setCompareSettings((prev: any) => normalizeSettingsMessageTemplates(mergedSettings(prev)));

            const mustDisable =
                !isProPlanOrHigher(selectedPlanName) && !isProPlanOrHigher(permissions?.manualPlan)

            if (
                mustDisable &&
                (settingsData?.isSelectedLanguageActivated ||
                    settingsData?.isDurationToSendFollowUpMessageActivated ||
                    proMessageSettings.some(({ activatedKey }) => settingsData?.[activatedKey]))
            ) {
                handleSaveSettings({
                    ...settingsData,
                    isSelectedLanguageActivated: false,
                    isDurationToSendFollowUpMessageActivated: false,
                    ...Object.fromEntries(proMessageSettings.map(({ activatedKey }) => [activatedKey, false])),
                });
            }
        }

        setPlanName(selectedPlanName);
        setLoadingPage(false)
    }
    useEffect(() => {
        if (selectedPlanName) {
            getFireData();
        }
    }, [selectedPlanName]);

    const sendPubSubData = async (data: any) => {
        const topicNames = ["settings"]
        const instanceResponse = await fetch('/api/getInstance');
        const instanceResponseData = await instanceResponse.json();
        const message = {
            settings: data,
            greenAPIId: instanceResponseData.instance.idInstance,
            storeId: instanceResponseData.instance.shop,
            greenAPIKey: instanceResponseData.instance?.apiTokenInstance,
            greenAPIUrl: instanceResponseData.instance.apiUrl,
            provider: instanceResponseData.instance?.provider,
        }
        const pubSubRespone = await fetch('/api/sendPubSubData', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ message, topicNames }),
        });
        const pubSubResponeData = await pubSubRespone.json();
        // console.log("pubSubResponeData", pubSubResponeData);
    };

    const handleSaveSettings = async ({
        durationToSendMessage,
        notificationStatus,
        followUpMessage,
        durationToSendFollowUpMessage,
        preferredLanguages,
        isDurationToSendFollowUpMessageActivated,
        isDurationToSendMessageActivated,
        isSelectedLanguageActivated,
        ...proMessageValues
        // judgeme 
    }: any) => {
        try {
            setSaveButtonLoading("doLoad")
            const settingsData = normalizeSettingsMessageTemplates({
                durationToSendMessage,
                notificationStatus: new Boolean(notificationStatus).toString(),
                followUpMessage: followUpMessage || "",
                durationToSendFollowUpMessage,
                preferredLanguages: preferredLanguages || [],
                selectedLanguage: settings.selectedLanguage,
                isDurationToSendFollowUpMessageActivated,
                isDurationToSendMessageActivated,
                isSelectedLanguageActivated,
                ...Object.fromEntries(proMessageSettings.flatMap(({ messageKey, durationKey, activatedKey }) => [
                    [messageKey, proMessageValues[messageKey] || settings[messageKey]],
                    ...(durationKey ? [[durationKey, proMessageValues[durationKey] || settings[durationKey]]] : []),
                    [activatedKey, Boolean(proMessageValues[activatedKey])],
                ])),
                // set on the WhatsApp Recovery Automation page; passed through so this save and its pub/sub message keep them
                ...Object.fromEntries(automationOnlyKeys
                    .filter((key) => proMessageValues[key] !== undefined)
                    .map((key) => [key, proMessageValues[key]]))
                // judgeme
            });
            console.log('settingsData.................>', settingsData)
            const response = await fetch('/api/saveSettings', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(settingsData),
            })

            const responsedata = await response.json();
            if (responsedata.success) {
                await sendPubSubData(settingsData);
                const savedSettings = { ...settings, ...settingsData };
                setSettings(savedSettings);
                setCompareSettings(savedSettings);
                shopify.toast.show(t("global.toastMessage.successSettingsSaved"))
                return { success: true }
            } else {
                shopify.toast.show(t("global.toastMessage.faliedSettingsSaved"))
            }
        } catch (error) {
            console.log("error occured on handleSaveSettings", error)
        } finally {
            setSaveButtonLoading(null)
        }
    }

    const languageOptions = [
        {
            label: 'English',
            value: 'en',
            prefix: <Icon source={LanguageFilledIcon} />,
        },
        {
            label: 'Español',
            value: 'es',
            prefix: <Icon source={LanguageFilledIcon} />,
        },
        {
            label: 'Português',
            value: 'pt',
            prefix: <Icon source={LanguageFilledIcon} />,
        },
        {
            label: 'Français',
            value: 'fr',
            prefix: <Icon source={LanguageFilledIcon} />,
        },
        {
            label: 'Deutsch',
            value: 'de',
            prefix: <Icon source={LanguageFilledIcon} />,
        },
        {
            label: 'Italiano',
            value: 'it',
            prefix: <Icon source={LanguageFilledIcon} />,
        }
    ];

    const handleLanguageChange = (value: any) => {
        setSettings((p: any) => ({ ...p, selectedLanguage: value }))
        setCompareSettings((p: any) => ({ ...p, selectedLanguage: value }))
        const formData = new FormData()
        formData.append("selectedAppLanugage", value);
        formData.append("actionType", "languageChange");
        submit(formData, { method: "post" });
    }

    const handleActivateButton = async (buttonType: string) => {
        const settingKey = activateButtons[buttonType];
        setSettings((p: any) => ({ ...p, [settingKey]: !settings[settingKey] }))
        setCompareSettings((p: any) => ({ ...p, [settingKey]: !settings[settingKey] }))
        if (settingKey) {
            setLoading((p: any) => ({ ...p, activeButton: buttonType }))
            const { success }: any = await handleSaveSettings({ ...settings, [settingKey]: !settings[settingKey] });
            if (success) {
                getFireData()
            }
            // shopify.toast.show(t("global.toastMessage.settingsActivateButtonStatus", { status: !settings[settingKey] ? t("settings.activated") : t("settings.deactivated") }))
            setLoading((p: any) => ({ ...p, activeButton: null }))
        }
    };

    const handleDiscardChanges = () => {
        setSettings(compareSettings)
        shopify.saveBar.hide('settings-save-bar');
    }

    return (
        <div className="body">
            <div className='start_page'>
                <div className='start_main_container setting-page-wrap'>
                    {/* <div className='mb-6'>
                        <TopSaleBanner btnClass="saleBannerButton" className="long_banner_setting_page" />
                    </div> */}
                    <div className='flex flex-row justify-between mb-4'>
                        <div className='settings-title'>
                            <Text variant="headingLg" as="h5">
                                {t('settings.title')}
                            </Text>
                        </div>
                        <Select
                            label=""
                            options={languageOptions}
                            onChange={handleLanguageChange}
                            value={settings.selectedLanguage}
                        />
                    </div>
                    <div>
                        <div className='w-full'>
                            <SettingsSection
                                t={t}
                                isSettingsLoading={isSettingsLoading}
                                settings={settings}
                                setSettings={setSettings}
                                loading={loading}
                                handleActivateButton={handleActivateButton}
                                languages={languages}
                                setLanguageSearchValue={setLanguageSearchValue}
                                languageSearchValue={languageSearchValue}
                                isProPlanOrHigher={isProPlanOrHigher}
                                selectedPlanName={selectedPlanName}
                                permissions={permissions}
                                isMessageLoading={isMessageLoading}
                            />

                        </div>
                    </div>
                    <div className='mt-4'>
                        <ConnectAndTestCards shop={loaderData.shop} t={t} />
                    </div>
                    <div className='mb-8 sm:mb-10 md:mb-16'></div>
                    <PlanSection
                        t={t}
                        loadingPage={loadingPage}
                        loadingButton={isLoadingPlanButton}
                        planName={planName}
                        handlePlanSelect={handlePlanSelect}
                        trialEligible={loaderData?.trialEligible}
                        pageType={"settings"}
                    />
                </div>
                <SaveBarComponent
                    onSave={() => handleSaveSettings({ ...settings })}
                    isLoading={isSaveButtonLoading}
                    onDiscard={handleDiscardChanges}
                    saveText={t("settings.messageBoxSaveButton")}
                    discardText="Discard"
                    variant="primary"
                    id="settings-save-bar"
                />
            </div>
        </div>
    );
};


export default Settings;
