import { Text } from '@shopify/polaris';
import '../StartPage.css';
import { useTranslation } from 'react-i18next';
import WhatWeDoSection from '~/components/WelcomPage/WhatWeDoSection';
import { authenticate } from '~/shopify.server';
import Overview from '~/components/global/Overview/Overview';

export const loader = async ({ request }: any) => {
    try {
        const { session } = await authenticate.admin(request)
        return { shop: session.shop }
    } catch (error) {
        console.log("error occured on app.welcomeconnect page loader", error)
        return {}
    }
}

// Dashboard: overview only. The QR code / connection and the test message live on
// Settings (ConnectAndTestCards); the message texts live on WhatsApp Recovery Automation.
const WelcomeConnect = () => {
    const { t } = useTranslation()

    return (
        <div className="bg-[#f1f1f1]">
            <div className='start_page start_page_wrapper sm:!max-w-[100%]  px-4 md:px-0 cust_start_pg_wrap'>
                <div className="lets_start_main_container dashboard_page_wrap">
                    <div className='text-center md:text-left cust_dash_title'>
                        <Text variant="headingLg" as="h5">
                            {t("dashboard.title")}
                        </Text>
                    </div>
                    <div className='mb-4'>
                        <p className='text-[13px] md:text-left mt-[6px] mb-4'>
                            {t("dashboard.authSubTitle")}
                        </p>
                        <Overview />
                    </div>
                    <div>
                        <WhatWeDoSection t={t} />
                    </div>
                </div>
            </div>
        </div>
    );
};

export default WelcomeConnect;
