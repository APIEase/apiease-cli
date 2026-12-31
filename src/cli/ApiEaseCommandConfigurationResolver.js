import { ApiEaseHomeConfigurationResolver } from '../config/ApiEaseHomeConfigurationResolver.js';

const CONFIGURATION_VARIABLE_NAMES = {
  apiBaseUrl: 'APIEASE_BASE_URL',
  apiKey: 'APIEASE_API_KEY',
  shopDomain: 'APIEASE_SHOP_DOMAIN',
};
const REQUIRED_CONFIGURATION_FIELDS = [
  { path: 'apiBaseUrl', code: 'REQUIRED', message: 'API base URL is required.' },
  { path: 'apiKey', code: 'REQUIRED', message: 'API key is required.' },
  { path: 'shopDomain', code: 'REQUIRED', message: 'Shop domain is required.' },
];

class ApiEaseCommandConfigurationResolver {
  constructor({
    apiEaseHomeConfigurationResolver = new ApiEaseHomeConfigurationResolver(),
    processEnvironment = process.env,
  } = {}) {
    this.apiEaseHomeConfigurationResolver = apiEaseHomeConfigurationResolver;
    this.processEnvironment = processEnvironment;
  }

  async resolveConfiguration({
    explicitApiBaseUrl,
    explicitApiKey,
    explicitShopDomain,
    explicitEnvironment,
    requiredConfigurationFieldPaths = REQUIRED_CONFIGURATION_FIELDS.map(({ path }) => path),
  } = {}) {
    const flagConfiguration = {
      apiBaseUrl: explicitApiBaseUrl,
      apiKey: explicitApiKey,
      shopDomain: explicitShopDomain,
    };
    const inheritedConfiguration = this.readEnvironmentConfiguration(this.processEnvironment);
    const configuration = this.fillMissingConfiguration(flagConfiguration, inheritedConfiguration);
    if (explicitEnvironment === undefined && this.hasCompleteConfiguration(configuration)) {
      return this.buildSuccessResult(configuration);
    }

    const environmentVariablesResult = await this.apiEaseHomeConfigurationResolver.resolveEnvironmentVariables({
      environment: explicitEnvironment,
    });
    if (!environmentVariablesResult.ok) {
      return environmentVariablesResult;
    }

    const homeConfiguration = this.readEnvironmentConfiguration(environmentVariablesResult.environmentVariables);
    if (explicitEnvironment !== undefined) {
      return this.resolveSelectedProfile({ homeConfiguration, flagConfiguration, inheritedConfiguration });
    }

    const completeConfiguration = this.fillMissingConfiguration(configuration, homeConfiguration);
    const missingFields = REQUIRED_CONFIGURATION_FIELDS.filter(({ path }) => (
      requiredConfigurationFieldPaths.includes(path) && !completeConfiguration[path]
    ));
    return this.buildMissingConfigurationFailure(missingFields) ?? this.buildSuccessResult(completeConfiguration);
  }

  resolveSelectedProfile({ homeConfiguration, flagConfiguration, inheritedConfiguration }) {
    const missingFields = REQUIRED_CONFIGURATION_FIELDS.filter(({ path }) => !homeConfiguration[path]?.trim());
    if (missingFields.length > 0) {
      return this.buildMissingConfigurationFailure(missingFields);
    }

    const conflictingFields = REQUIRED_CONFIGURATION_FIELDS.filter(({ path }) => (
      [flagConfiguration[path], inheritedConfiguration[path]].some(value => (
        value !== undefined && value !== homeConfiguration[path]
      ))
    ));
    if (conflictingFields.length > 0) {
      return this.buildProfileConflictFailure(conflictingFields);
    }

    return this.buildSuccessResult(homeConfiguration);
  }

  readEnvironmentConfiguration(environmentVariables) {
    return Object.fromEntries(Object.entries(CONFIGURATION_VARIABLE_NAMES).map(
      ([field, variableName]) => [field, environmentVariables[variableName]],
    ));
  }

  fillMissingConfiguration(configuration, fallbackConfiguration) {
    return {
      apiBaseUrl: configuration.apiBaseUrl || fallbackConfiguration.apiBaseUrl,
      apiKey: configuration.apiKey || fallbackConfiguration.apiKey,
      shopDomain: configuration.shopDomain || fallbackConfiguration.shopDomain,
    };
  }

  hasCompleteConfiguration(configuration) {
    return REQUIRED_CONFIGURATION_FIELDS.every(({ path }) => Boolean(configuration[path]));
  }

  buildMissingConfigurationFailure(fieldErrors) {
    if (fieldErrors.length === 0) {
      return null;
    }

    return {
      ok: false,
      errorCode: 'APIEASE_COMMAND_CONFIGURATION_MISSING',
      message: 'Required APIEase configuration is missing.',
      fieldErrors,
    };
  }

  buildProfileConflictFailure(conflictingFields) {
    return {
      ok: false,
      errorCode: 'APIEASE_COMMAND_CONFIGURATION_CONFLICT',
      message: 'Connection overrides must match the selected APIEase profile.',
      fieldErrors: conflictingFields.map(({ path }) => ({
        path,
        code: 'CONFLICT',
        message: `${CONFIGURATION_VARIABLE_NAMES[path]} must match the selected profile.`,
      })),
    };
  }

  buildSuccessResult({ apiBaseUrl, apiKey, shopDomain }) {
    return {
      ok: true,
      apiBaseUrl,
      apiKey,
      shopDomain,
    };
  }
}

export { ApiEaseCommandConfigurationResolver };
