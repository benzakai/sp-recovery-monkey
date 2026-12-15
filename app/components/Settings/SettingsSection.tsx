import { Badge, Banner, BlockStack, Button, Card, InlineStack, Select, Text, Thumbnail } from '@shopify/polaris'
import React from 'react'
import SkeletonLoading from './SkeletonLoading'
import SettingsSecondBlock from './SettingsSecondBlock'
import MultiselectTagCombobox from '../MultiselectTagCombobox'

export default function SettingsSection({
    t,
    isSettingsLoading,
    settings,
    setSettings,
    loading,
    handleActivateButton,
    languages,
    setLanguageSearchValue,
    languageSearchValue,
    isProPlanOrHigher,
    selectedPlanName,
    permissions,
    isMessageLoading
}: any) {
    const options = [
        { label: t("settings.durationLable10Min"), value: 'After 10 min' },
        { label: t("settings.durationLable15Min"), value: 'After 15 min' },
        { label: t("settings.durationLable20Min"), value: 'After 20 min' },
        { label: t("settings.durationLable25Min"), value: 'After 25 min' },
        { label: t("settings.durationLable30Min"), value: 'After 30 min' },
        { label: t("settings.durationLable60Min"), value: 'After 60 min' },
    ];
    return (
        <div className='setting-block'>
            <div className='settings_secion-1 setting_right_cart'>

                <BlockStack gap="400">
                    <Card roundedAbove="sm">
                        {isSettingsLoading ? (
                            <SkeletonLoading />
                        ) : (
                            <SettingsSecondBlock
                                children={
                                    <div className="w-full md:w-1/3 field">
                                        <Select
                                            options={options}
                                            label=""
                                            onChange={(v) => {
                                                setSettings({ ...settings, durationToSendMessage: v })
                                            }}
                                            value={settings.durationToSendMessage}
                                        />
                                    </div>
                                }
                                title={t("settings.scheduleMessages")}
                                description={t("settings.scheduleMessagesDescription")}
                                activateButtonTitle={settings.isDurationToSendMessageActivated ? t("aiSettings.turnOff") : t("aiSettings.turnOn")}
                                isActivateButtonLoading={loading.activeButton === "durationToSendMessageActivateButton"}
                                isActivateButtonDisabled={loading.activeButton}
                                handleActivateButton={handleActivateButton}
                                buttonType={"durationToSendMessageActivateButton"}
                                isActivated={settings.isDurationToSendMessageActivated}
                            />
                        )}
                        <div className='border-t border-[#e1e3e5] my-3'></div>
                        {isSettingsLoading ? (
                            <SkeletonLoading

                                secondLines={4}
                            />
                        ) : (
                            <SettingsSecondBlock
                                children={
                                    <div className="w-full md:w-3/4">
                                        <MultiselectTagCombobox
                                            placeholder={t("settings.multiLanguageFieldPlaceholder")}
                                            data={languages}
                                            selectedTags={settings.preferredLanguages}
                                            setSelectedTags={(v: any) => {
                                                if (v?.length === 0) return shopify.toast.show(t("global.toastMessage.multiLanguageFieldWarning"))
                                                setSettings({ ...settings, preferredLanguages: v })
                                            }}
                                            value={languageSearchValue}
                                            setValue={setLanguageSearchValue}
                                            isDisabled={!isProPlanOrHigher(selectedPlanName) && !isProPlanOrHigher(permissions?.manualPlan)}
                                        />
                                    </div>
                                }
                                title={t("settings.multiLanguageTitle")}
                                description={t("settings.multiLanguageDescription")}
                                availableOn={"Pro"}
                                activateButtonTitle={settings.isSelectedLanguageActivated ? t("settings.deactivate") : t("settings.activate")}
                                isActivateButtonLoading={loading.activeButton === "languageSelectActivateButton"}
                                isActivateButtonDisabled={(!isProPlanOrHigher(selectedPlanName) && !isProPlanOrHigher(permissions?.manualPlan)) || loading.activeButton}
                                handleActivateButton={handleActivateButton}
                                buttonType={"languageSelectActivateButton"}
                                isActivated={settings.isSelectedLanguageActivated}
                            />
                        )}
                    </Card>
                    {/* <Card roundedAbove="sm">
                        <div className='p-4'>
                            <InlineStack wrap={false} gap="400">
                                <Thumbnail
                                    source="/images/judgemeLogo.webp"
                                    alt="Judge.me logo"
                                    size='small'
                                />
                                <div>
                                    <Text as="p" variant="bodyLg" fontWeight="bold">Judge.me<span className='pl-2'><Badge tone='info' >Pro</Badge></span></Text>
                                    <Text as="p" variant="bodyLg">Gather Valuable Reviews with Judge.me Integration.</Text>
                                </div>
                            </InlineStack>
                            <div className='pt-4'>
                                <Banner >
                                    <Text as="p" variant="bodyLg">
                                        This review request flow requires integration with Judge.me Product Reviews app.
                                    </Text>
                                </Banner>
                            </div>
                            <div className='flex pt-4 justify-end'>
                                <Button
                                    variant="primary" tone={settings.judgeme === "yes" ? "critical" : undefined}
                                    size='large' loading={isSettingsLoading || loading.judgemeButtonLoading}
                                    disabled={!isProPlanOrHigher(selectedPlanName) && !isProPlanOrHigher(permissions?.manualPlan)}
                                    onClick={async () => {
                                        setLoading((p: any) => ({ ...p, judgemeButtonLoading: true }))
                                        const { success }: any = await handleSaveSettings({ ...settings, judgeme: settings.judgeme === "yes" ? "no" : "yes" })
                                        success && setSettings((prev: any) => ({ ...prev, judgeme: settings.judgeme === "yes" ? "no" : "yes" }))
                                        setLoading((p: any) => ({ ...p, judgemeButtonLoading: false }))
                                    }}
                                >{settings.judgeme === "yes" ? "Deactivate Review Request flow" : "Activate Review Request flow"}</Button>
                            </div>
                        </div>
                    </Card> */}
                </BlockStack>
            </div>
        </div>
    )
}
