import { CrudResourceDefinitionCollection } from '../crud/CrudResourceDefinitionCollection.js';

const CREATE_COMMAND_NAME = 'create';
const CONFIG_COMMAND_NAME = 'config';
const DELETE_COMMAND_NAME = 'delete';
const APPLY_COMMAND_NAME = 'apply';
const DESIGN_CONTEXT_COMMAND_NAME = 'design-context';
const INIT_COMMAND_NAME = 'init';
const PULL_COMMAND_NAME = 'pull';
const READ_COMMAND_NAME = 'read';
const RENAME_COMMAND_NAME = 'rename';
const UPGRADE_COMMAND_NAME = 'upgrade';
const UPDATE_COMMAND_NAME = 'update';
const VALIDATE_COMMAND_NAME = 'validate';
const VERSION_FLAG = '--version';
const HELP_FLAG = '--help';
const PROFILE_COMMANDS = new Set([
  APPLY_COMMAND_NAME, CONFIG_COMMAND_NAME, CREATE_COMMAND_NAME, DELETE_COMMAND_NAME, DESIGN_CONTEXT_COMMAND_NAME,
  INIT_COMMAND_NAME, PULL_COMMAND_NAME, READ_COMMAND_NAME, UPDATE_COMMAND_NAME, VALIDATE_COMMAND_NAME,
]);
const PROFILE_SELECTOR = '--environment';
const PROFILE_OPTIONS = new Set([PROFILE_SELECTOR, '--api-key', '--base-url', '--shop-domain']);

class TopLevelCliCommandRouter {
  constructor({
    crudResourceDefinitionCollection = new CrudResourceDefinitionCollection(),
  } = {}) {
    this.crudResourceDefinitionCollection = crudResourceDefinitionCollection;
  }

  resolveCommand({
    commandArguments,
    createRequestCommand,
    readRequestCommand,
    updateRequestCommand,
    deleteRequestCommand,
    initProjectCommand,
    pullProjectCommand,
    designContextCommand,
    validateProjectCommand,
    applyProjectCommand,
    renameProjectResourceCommand,
    upgradeProjectCommand,
    versionCommand,
    profileConfigurationCommand,
  }) {
    const commandName = commandArguments[0];
    if (!commandName) {
      return this.buildFailureResult('Missing command.');
    }

    if (commandName === VERSION_FLAG) {
      return this.buildSuccessResult(versionCommand);
    }

    if (commandName === HELP_FLAG) {
      return { ok: true, help: true };
    }

    const profileOptionError = findProfileOptionError(commandArguments);
    if (profileOptionError) {
      return this.buildFailureResult(profileOptionError);
    }

    if (commandName === CONFIG_COMMAND_NAME) {
      return this.buildSuccessResult(profileConfigurationCommand);
    }

    if (commandName === INIT_COMMAND_NAME) {
      return this.buildSuccessResult(initProjectCommand);
    }

    if (commandName === PULL_COMMAND_NAME) {
      return this.buildSuccessResult(pullProjectCommand);
    }

    if (commandName === DESIGN_CONTEXT_COMMAND_NAME) {
      return this.buildSuccessResult(designContextCommand);
    }

    if (commandName === VALIDATE_COMMAND_NAME) {
      return this.buildSuccessResult(validateProjectCommand);
    }

    if (commandName === APPLY_COMMAND_NAME) {
      return this.buildSuccessResult(applyProjectCommand);
    }

    if (commandName === RENAME_COMMAND_NAME) {
      return this.buildSuccessResult(renameProjectResourceCommand);
    }

    if (commandName === UPGRADE_COMMAND_NAME) {
      return this.buildSuccessResult(upgradeProjectCommand);
    }

    const crudCommand = this.readCrudCommand({
      commandName,
      createRequestCommand,
      readRequestCommand,
      updateRequestCommand,
      deleteRequestCommand,
    });
    if (!crudCommand) {
      return this.buildFailureResult(`Unknown command: ${commandName}`);
    }

    const resourceValidationResult = this.validateCrudResource({ commandArguments, commandName });
    if (!resourceValidationResult.ok) {
      return resourceValidationResult;
    }

    return this.buildSuccessResult(crudCommand);
  }

  buildUsageText() {
    const supportedResourceToken = this.buildSupportedResourceToken();
    return [
      'Usage: apiease <command> [options]',
      '',
      'Commands:',
      `  create ${supportedResourceToken}   Create a resource from a definition file.`,
      `  read ${supportedResourceToken}     Read a resource by identifier.`,
      `  update ${supportedResourceToken}   Update a resource by identifier from a definition file.`,
      `  delete ${supportedResourceToken}   Delete a resource by identifier.`,
      '  config --environment <name>       Show local profile configuration.',
      '  init [project-name] [--from-existing-resources]   Initialize a new APIEase project.',
      '  pull                              Pull verified Project API resources.',
      '  design-context [--resource-path <path>]   Report project status and check the synchronization baseline.',
      '  validate                          Validate the complete project without execution.',
      '  apply [--require-approval]        Apply immediately or submit for deferred approval.',
      '  rename <resource-type> <old-handle> <new-handle>   Rename a bound project resource.',
      '  upgrade [--check | --dry-run] [--on-conflict overwrite|ignore]   Update project instructions and template files.',
      '',
      'Options:',
      '  --environment <name>              Select ~/.apiease/.env.<name> for this command.',
      '  --base-url <url>                  APIEase base URL.',
      '  --shop-domain <shop-domain>       Shopify shop domain.',
      '  --api-key <api-key>               APIEase API key.',
      '  --require-approval                Submit an immutable proposal without live mutation.',
      '  --json                            Emit one JSON result document.',
      '  --help                            Show this help.',
      '  --version                         Print the installed apiease CLI version.',
    ].join('\n');
  }

  readCrudCommand({
    commandName,
    createRequestCommand,
    readRequestCommand,
    updateRequestCommand,
    deleteRequestCommand,
  }) {
    if (commandName === CREATE_COMMAND_NAME) {
      return createRequestCommand;
    }

    if (commandName === READ_COMMAND_NAME) {
      return readRequestCommand;
    }

    if (commandName === UPDATE_COMMAND_NAME) {
      return updateRequestCommand;
    }

    if (commandName === DELETE_COMMAND_NAME) {
      return deleteRequestCommand;
    }

    return null;
  }

  validateCrudResource({ commandArguments, commandName }) {
    const resourceName = commandArguments[1];
    if (!resourceName || resourceName.startsWith('--')) {
      return this.buildFailureResult(`Missing required resource argument for ${commandName}.`);
    }

    if (!this.crudResourceDefinitionCollection.findResourceDefinition(resourceName)) {
      return this.buildFailureResult(`Unsupported resource for ${commandName}: ${resourceName}.`);
    }

    return { ok: true };
  }

  buildSupportedResourceToken() {
    return `<${this.crudResourceDefinitionCollection.listSupportedResourceNames().join('|')}>`;
  }

  buildSuccessResult(command) {
    return {
      ok: true,
      command,
    };
  }

  buildFailureResult(message) {
    return {
      ok: false,
      message,
    };
  }
}

function findProfileOptionError([commandName, ...args]) {
  if (!PROFILE_COMMANDS.has(commandName)) return null;

  const optionNames = args.map(argument => argument.split('=', 1)[0]);
  if (!optionNames.includes(PROFILE_SELECTOR)) return null;

  const seenOptions = new Set();
  for (const [index, option] of optionNames.entries()) {
    if (!PROFILE_OPTIONS.has(option)) continue;
    if (seenOptions.has(option)) return `Specify ${option} only once when selecting a named profile.`;
    seenOptions.add(option);

    const argument = args[index];
    const hasInlineValue = argument !== option;
    if (hasInlineValue && commandName !== CONFIG_COMMAND_NAME) {
      return `Pass the value for ${option} as a separate argument when selecting a named profile.`;
    }
    const value = hasInlineValue ? argument.slice(option.length + 1) : args[index + 1];
    if (!value || value.startsWith('--')) return `Missing value for ${option}.`;
  }
  return null;
}

export { TopLevelCliCommandRouter };
