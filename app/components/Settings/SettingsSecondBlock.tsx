import { Badge, BlockStack, Button, InlineStack, Text } from "@shopify/polaris";


export default function SettingsSecondBlock({
    children = <></>,
    title = 'Title',
    description = 'Setting Description',
    availableOn = '',
    toneType = "info",
    activateButtonTitle = "Activate",
    isActivated = false,
    isActivateButtonLoading = false,
    handleActivateButton,
    buttonType = '',
    isActivateButtonDisabled = false,
    className = 'p-4'
}: any) {
    return (
        <div className={className}>
            <BlockStack>
                <InlineStack direction="row" align="space-between" blockAlign="start" wrap={false} gap="200">
                    {title && <p className="text-[13px] font-semibold">
                        {title}
                        {/* the badge sits under the title on mobile, next to it from md up */}
                        {availableOn && <span className='block mt-1 md:inline md:mt-0 md:pl-2'><Badge tone={toneType} >{availableOn}</Badge></span>}
                    </p>}
                    {buttonType && <div className='shrink-0'><Button
                        disabled={isActivateButtonDisabled}
                        // tone={isActivated ? 'critical' : 'success'}
                        variant="secondary"
                        loading={isActivateButtonLoading}
                        onClick={() => handleActivateButton(buttonType)}
                    >{activateButtonTitle}</Button></div>}
                </InlineStack>
                <p className="text-[13px] text-wrap mb-2 mt-1 cust_chatbot_desc">
                    {description}
                </p>
                {children}
            </BlockStack>
        </div>
    )
}
