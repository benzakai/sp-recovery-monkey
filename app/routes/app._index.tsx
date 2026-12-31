import { useEffect, useState } from 'react';
import '../StartPage.css';
import { useActionData, useLoaderData, useNavigate, useOutletContext, useSubmit } from '@remix-run/react';
import { authenticate } from "../shopify.server";
import { downgradeToFree, isTestStore } from '~/services/downgradeToFree.server';
import { trialDaysFor } from '~/services/planTrial.server';
import { useTranslation } from 'react-i18next';
import PlanSection from '~/components/Settings/PlanSection';
import db from '../db.server';
import WelcomePage from '~/components/HomePage/WelcomePage/WelcomePage';
import { manageOnboarding } from '~/lib/onboarding/common';


export const action = async ({ request }: any) => {
  const { session } = await authenticate.admin(request)
  const formData = await request.formData();
  const type = formData.get("type");
  if (type === "managePlan") {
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
  } else {
    try {
      const selectedAppLanugage = formData.get("selectedAppLanugage");
      let savedLanguage;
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
      return { success: true, savedAppLangnuage: savedLanguage?.language };
    } catch (error) {
      console.log("error occured on app._index action", error)
      return {}
    }
  }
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

export default function Index() {

  const { t } = useTranslation()
  const [planName, setPlanName] = useState('not set');
  const [isLoadingPlanButton, setLoadingPlanButton] = useState(null)
  const submit = useSubmit();
  const loaderData: any = useLoaderData()
  const actionData = useActionData()
  const navigate = useNavigate()
  const [selectedLanguage, setSelectedLanguage] = useState('en');
  const { setSelectedPlanName, selectedPlanName }: any = useOutletContext()

  useEffect(() => {
    if (actionData?.success) {
      if (actionData?.planName === "Free") {
        setPlanName(actionData?.planName);
        setSelectedPlanName(actionData?.planName)
        setLoadingPlanButton(null)
        shopify.toast.show(t("global.toastMessage.downgradedToFree"));
      }
    } else if (actionData?.success === false && actionData?.planName === "Free") {
      setLoadingPlanButton(null)
      shopify.toast.show(t("global.toastMessage.planChangeFailed"), { isError: true });
    }
  }, [actionData])

  useEffect(() => {
    if (selectedPlanName) {
      setPlanName(selectedPlanName)
    }
  }, [selectedPlanName])

  useEffect(() => {
    manageOnboarding({ data: {} });
  }, [])

  const handlePlanSelect = (planName: any) => {
    setLoadingPlanButton(planName)
    const formData = new FormData();
    formData.append("type", "managePlan");
    formData.append("planName", planName);
    submit(formData, { method: "post" });
  };

  const handleLanguageChange = (value: any) => {
    setSelectedLanguage(value);
    const formData = new FormData()
    formData.append("type", "manageLanguage");
    formData.append("selectedAppLanugage", value);
    formData.append("actionType", "languageChange");
    submit(formData, { method: "post" });
  }

  return (
    <WelcomePage
      loaderData={loaderData}
      actionData={actionData}
      handleLanguageChange={handleLanguageChange}
      selectedLanguage={selectedLanguage}
      setSelectedLanguage={setSelectedLanguage}
      shop={loaderData.shop}
      PlanSect={<PlanSection
        t={t}
        loadingPage={false}
        loadingButton={isLoadingPlanButton}
        planName={planName}
        handlePlanSelect={handlePlanSelect}
        trialEligible={loaderData?.trialEligible}
        pageType={"home"}
      />}
    />
  );

};
