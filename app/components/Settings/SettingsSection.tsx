import { Badge, Banner, BlockStack, Button, Card, InlineStack, Text, Thumbnail } from '@shopify/polaris'
import React from 'react'
import SkeletonLoading from './SkeletonLoading'
import SettingsSecondBlock from './SettingsSecondBlock'
import MultiselectTagCombobox from '../MultiselectTagCombobox'
import JudgemeEmailCard from './JudgemeEmailCard'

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
    return (
        <div className='setting-block'>
            <div className='settings_secion-1 setting_right_cart'>

                <BlockStack gap="400">
                    <Card roundedAbove="sm">
                        {/* "Schedule messages" moved to the first message on the WhatsApp Recovery Automation page */}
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
                    <JudgemeEmailCard t={t} />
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
