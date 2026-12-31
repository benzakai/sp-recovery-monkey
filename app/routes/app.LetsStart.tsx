import { useEffect, useState } from 'react';
import '../StartPage.css';
import { useActionData, useLoaderData, useNavigate, useOutletContext, useSubmit } from '@remix-run/react';
import { authenticate } from "../shopify.server";
import { downgradeToFree, isTestStore } from '~/services/downgradeToFree.server';
import { trialDaysFor } from '~/services/planTrial.server';

export const loader = async ({ request }: any) => {
    const { admin } = await authenticate.admin(request);
    return { trialEligible: (await trialDaysFor(admin)) > 0 };
};
import { useTranslation } from 'react-i18next';
import PlanSection from '~/components/Settings/PlanSection';
import Testimonials from '~/components/HomePage/Testimonials/Testimonials';
import TopSaleBanner from '~/components/global/TopSaleBanner';

export const action = async ({ request }: any) => {
    const { session } = await authenticate.admin(request)
    const formData = await request.formData();
    const planName = formData.get("planName");
    // console.log("planName", planName);
    if (planName === "Free") {
        // cancels a paid plan first (if any), so a paying store is never just relabelled as Free
        const { billing } = await authenticate.admin(request);
        try {
            await downgradeToFree(billing, session.shop);
        } catch (error) {
            console.error(`[managePlan] Downgrade to Free failed for ${session.shop}`, error);
            return { success: false, planName };
        }
    } else {
        const { billing, admin } = await authenticate.admin(request);
        // same trial rule as every other plan page: 7 days on the store's first paid plan only
        const trialDays = await trialDaysFor(admin);
        const okay = await billing.require({
            plans: [planName],
            isTest: isTestStore(session.shop),
            onFailure: async () => billing.request({
                plan: planName,
                isTest: isTestStore(session.shop),
                trialDays
            }),
        });
    }
    return { success: true, planName };
};

const LetsStart = () => {
    const { t } = useTranslation()
    const [planName, setPlanName] = useState('not set');
    const [isLoadingPlanButton, setLoadingPlanButton] = useState(null)
    const submit = useSubmit();
    const actionData = useActionData()
    const loaderData: any = useLoaderData()
    const navigate = useNavigate()
    const { setSelectedPlanName }: any = useOutletContext()

    useEffect(() => {
        if (actionData?.success) {
            if (actionData?.planName === "Free") {
                setPlanName(planName);
                setSelectedPlanName("Free")
                shopify.toast.show(t("global.toastMessage.successSubscriptionCreated"));
                navigate('/app')
            }
        } else if (actionData?.success === false && actionData?.planName === "Free") {
            setLoadingPlanButton(null)
            shopify.toast.show(t("global.toastMessage.planChangeFailed"), { isError: true });
        }
    }, [actionData])

    const handlePlanSelect = (planName: any) => {
        setLoadingPlanButton(planName)
        const formData = new FormData();
        formData.append("planName", planName);
        submit(formData, { method: "post" });
    };

    return (
        <div className="body justify-center">
            <div className="start_page">
                {/* <div className="w-full flex justify-center mb-12">
                    <TopSaleBanner btnClass="saleBannerButton" className='cursor-pointer' />
                </div> */}

                <div className="letstart">
                    <PlanSection
                        t={t}
                        loadingPage={false}
                        loadingButton={isLoadingPlanButton}
                        planName={planName}
                        handlePlanSelect={handlePlanSelect}
                        trialEligible={loaderData?.trialEligible}
                        pageType={"letsStart"}
                    />
                </div>

                <Testimonials />
            </div>
        </div>
    );




};

export default LetsStart;
