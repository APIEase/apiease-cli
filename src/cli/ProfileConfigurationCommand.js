import { ApiEaseCommandConfigurationResolver } from './ApiEaseCommandConfigurationResolver.js';
import { parseCommandOptions } from './CommandOptionParser.js';

class ProfileConfigurationCommand {
  constructor({
    apiEaseCommandConfigurationResolver = new ApiEaseCommandConfigurationResolver(),
    stdout = process.stdout,
    stderr = process.stderr,
  } = {}) {
    this.apiEaseCommandConfigurationResolver = apiEaseCommandConfigurationResolver;
    this.stdout = stdout;
    this.stderr = stderr;
  }

  async run(commandArguments) {
    const environment = this.readEnvironment(commandArguments);
    if (!environment) {
      this.stderr.write('Usage: apiease config --environment <name> [--json]\n');
      return 1;
    }

    const configuration = await this.apiEaseCommandConfigurationResolver.resolveConfiguration({
      explicitEnvironment: environment,
    });
    if (!configuration.ok) return this.writeFailure(configuration);

    const endpoint = URL.canParse(configuration.apiBaseUrl) ? new URL(configuration.apiBaseUrl) : null;
    if (!endpoint || !['http:', 'https:'].includes(endpoint.protocol)
      || !/^[a-z\d-]+(?:\.[a-z\d-]+)+$/iu.test(configuration.shopDomain)) {
      return this.writeFailure({
        errorCode: 'APIEASE_COMMAND_CONFIGURATION_INVALID',
        message: 'The selected APIEase profile requires an HTTP(S) endpoint and a Shopify shop domain.',
      });
    }

    this.stdout.write(`${JSON.stringify({
      environment,
      endpointOrigin: endpoint.origin,
      shopDomain: configuration.shopDomain,
    }, null, 2)}\n`);
    return 0;
  }

  readEnvironment(commandArguments) {
    const options = parseCommandOptions(commandArguments.slice(1), {
      valueOptions: ['--environment'],
      allowInlineValues: true,
    });
    return options.ok ? options.optionMap['--environment'] : undefined;
  }

  writeFailure({ errorCode, message, fieldErrors = [] }) {
    this.stdout.write(`${JSON.stringify({ ok: false, errorCode, message, fieldErrors }, null, 2)}\n`);
    return 1;
  }
}

export { ProfileConfigurationCommand };
