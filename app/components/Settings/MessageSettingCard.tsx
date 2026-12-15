import { Card, Icon, Select, Spinner, Text } from '@shopify/polaris'
import { InfoIcon } from '@shopify/polaris-icons'
import SkeletonLoading from './SkeletonLoading'
import SettingsSecondBlock from './SettingsSecondBlock'
import { useLayoutEffect, useRef } from 'react'

// Grows with its text so the whole message is visible without a scrollbar (as in the Figma).
// The height is set inline so the page's mobile `.Polaris-Box .h-48` overrides cannot shrink it.
function AutoGrowTextarea({ value, minHeight, className, ...props }: any) {
    const ref = useRef<HTMLTextAreaElement>(null)
    useLayoutEffect(() => {
        const el = ref.current
        if (!el) return
        const fit = () => {
            el.style.height = 'auto'
            el.style.height = `${Math.max(el.scrollHeight, minHeight)}px`
        }
        fit()
        // the width changes on resize / rotation, which changes how many lines the text needs
        window.addEventListener('resize', fit)
        return () => window.removeEventListener('resize', fit)
    }, [value, minHeight])
    return <textarea ref={ref} rows={1} value={value ?? ''} className={`${className} overflow-hidden`} {...props} />
}

// One editable WhatsApp message (heading + body), its send timing and its Activate button.
// The message is stored as { header, content } like followUpMessage so the external sender reads it the same way.
export default function MessageSettingCard({
    t,
    isSettingsLoading,
    isMessageLoading,
    settings,
    setSettings,
    loading,
    handleActivateButton,
    isDisabled,
    title,
    description,
    messageKey,
    durationKey,
    activatedKey,
    buttonType,
    durationOptions,
    durationDescription,
    // optional title and Turn on/off button for the send-time row (used by the first abandoned-cart message)
    durationTitle = "",
    durationActivatedKey,
    durationButtonType,
    hint,
    bare = false,
    bareClassName = 'pb-6',
    availableOn = "pro",
}: any) {
    const updateMessage = (field: "header" | "content", value: string) => {
        setSettings((prev: any) => ({
            ...prev,
            [messageKey]: {
                ...prev[messageKey],
                [field]: value
            }
        }))
    }

    // bare renders the sections without their own Card so several messages can share one Card
    const Wrapper: any = bare ? 'div' : Card
    return (
        <Wrapper {...(bare ? { className: bareClassName } : { roundedAbove: "sm" })}>
            {isSettingsLoading ? (
                <SkeletonLoading
                    secondClass='w-10/12 mt-8 mb-4'
                    secondLines={14}
                />
            ) : (
                <SettingsSecondBlock
                    children={
                        <div className="w-full md:w-10/12">
                            <Card>
                                {isMessageLoading ? <div className='flex justify-center items-center h-72'>
                                    <Spinner accessibilityLabel="Loading message" size="large" />
                                </div> : <div className="flex-col" >
                                    <AutoGrowTextarea
                                        minHeight={28}
                                        className="w-full border-none outline-none text-base resize-none bg-transparent"
                                        value={settings?.[messageKey]?.header}
                                        onChange={(e) => updateMessage("header", e.target.value)}
                                        placeholder={t("settings.messageBoxHeadingPlaceholder")}
                                        disabled={isDisabled}
                                    />
                                    <AutoGrowTextarea
                                        minHeight={120}
                                        className="w-full text-base border-none outline-none resize-none bg-transparent"
                                        value={settings?.[messageKey]?.content}
                                        onChange={(e) => updateMessage("content", e.target.value)}
                                        placeholder={t("settings.messageBoxContentPlaceholder")}
                                        disabled={isDisabled}
                                    />
                                </div>}
                            </Card>
                            {hint && (
                                <div className="flex items-center gap-1 mt-2">
                                    <div className="flex shrink-0"><Icon source={InfoIcon} tone="subdued" /></div>
                                    <Text as="p" variant="bodySm" tone="subdued">{hint}</Text>
                                </div>
                            )}
                        </div>
                    }
                    // with a send time below, drop the bottom padding so the time reads as part of this message
                    className={durationKey ? 'px-4 pt-4' : 'p-4'}
                    title={title}
                    description={description}
                    availableOn={availableOn}
                    activateButtonTitle={settings[activatedKey] ? t("settings.deactivate") : t("settings.activate")}
                    isActivateButtonLoading={loading.activeButton === buttonType}
                    isActivateButtonDisabled={isDisabled || loading.activeButton}
                    handleActivateButton={handleActivateButton}
                    buttonType={buttonType}
                    isActivated={settings[activatedKey]}
                />
            )}
            {/* send time is shown only for delayed messages, cards without durationKey are sent right away */}
            {durationKey && (isSettingsLoading ? (
                <SkeletonLoading />
            ) : (
                <SettingsSecondBlock
                    children={
                        <div className="w-full md:w-1/3">
                            <Select
                                options={durationOptions}
                                label=""
                                disabled={isDisabled}
                                onChange={(v) => {
                                    setSettings((prev: any) => ({ ...prev, [durationKey]: v }))
                                }}
                                value={settings[durationKey]}
                            />
                        </div>
                    }
                    className='px-4 pb-4 pt-3'
                    title={durationTitle}
                    description={durationDescription}
                    buttonType={durationButtonType}
                    activateButtonTitle={durationActivatedKey && settings[durationActivatedKey] ? t("aiSettings.turnOff") : t("aiSettings.turnOn")}
                    isActivateButtonLoading={Boolean(durationButtonType) && loading.activeButton === durationButtonType}
                    isActivateButtonDisabled={isDisabled || loading.activeButton}
                    handleActivateButton={handleActivateButton}
                    isActivated={durationActivatedKey ? settings[durationActivatedKey] : false}
                />
            ))}
        </Wrapper>
    )
}
